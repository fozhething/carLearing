// ConfigLoader：加载、校验、归一化 levels.json
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as cc from 'cc';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { getMock, installDefaultBundleLoader, makeSmallLevel } from './helpers';

const JsonAsset: any = (cc as any).JsonAsset;
const here = path.dirname(fileURLToPath(import.meta.url));
const realLevels = JSON.parse(
  readFileSync(path.resolve(here, '..', 'assets', 'resources', 'config', 'levels.json'), 'utf8')
);

beforeEach(() => {
  getMock().reset();
  ConfigLoader.resetForTest();
  AssetsManager.resetForTest();
});

test('未加载时 getLevel 返回 null、levelCount 为 0', () => {
  assert.equal(ConfigLoader.isLoaded, false);
  assert.equal(ConfigLoader.levelCount, 0);
  assert.equal(ConfigLoader.getLevel(1), null);
  assert.deepEqual(ConfigLoader.getAllIds(), []);
});

test('loadAll 归一化并剔除多余字段，getLevel/getAllIds/levelCount 正确', async () => {
  const raw1 = {
    ...makeSmallLevel(1),
    extra: 'should-be-removed',
    cars: makeSmallLevel(1).cars.map((c) => ({ ...c, extra: 1 })),
  };
  installDefaultBundleLoader({ levels: [raw1, makeSmallLevel(2)] });
  const map = await ConfigLoader.loadAll();
  assert.equal(ConfigLoader.isLoaded, true);
  assert.equal(map.size, 2);
  assert.equal(ConfigLoader.levelCount, 2);
  assert.deepEqual(ConfigLoader.getAllIds(), [1, 2]);

  const lv1: any = ConfigLoader.getLevel(1);
  assert.ok(lv1);
  assert.deepEqual(Object.keys(lv1).sort(), ['cars', 'garages', 'levelId']);
  assert.equal(lv1.levelId, 1);
  assert.deepEqual(Object.keys(lv1.cars[0]).sort(), ['color', 'rotY', 'type', 'x', 'z']);
  assert.deepEqual(lv1.cars[0], makeSmallLevel(1).cars[0]);
  assert.equal(lv1.extra, undefined);
  assert.equal(lv1.cars[0].extra, undefined);
  assert.equal(ConfigLoader.getLevel(2)!.levelId, 2);
  assert.equal(ConfigLoader.getLevel(99), null);
});

test('含车库的关卡被归一化保留车库结构与出车顺序', async () => {
  const lv = makeSmallLevel(1, { garages: true });
  installDefaultBundleLoader({ levels: [lv] });
  await ConfigLoader.loadAll();
  const got = ConfigLoader.getLevel(1)!;
  assert.equal(got.garages.length, 1);
  assert.deepEqual(got.garages[0].cars, [
    { type: 'Sedan', color: 'Purple' },
    { type: 'Minivan', color: 'Brown' },
  ]);
  assert.equal(got.garages[0].x, -8);
});

test('非法关卡（车型/颜色/NaN/空 cars/空车库/重复 levelId）被 warn 并跳过', async () => {
  const good1 = makeSmallLevel(1);
  const badType: any = { levelId: 2, cars: [{ type: 'Boat', color: 'Blue', x: 0, z: 0, rotY: 0 }], garages: [] };
  const badColor: any = { levelId: 3, cars: [{ type: 'Sedan', color: 'Black', x: 0, z: 0, rotY: 0 }], garages: [] };
  const badNaN: any = { levelId: 4, cars: [{ type: 'Sedan', color: 'Blue', x: NaN, z: 0, rotY: 0 }], garages: [] };
  const emptyCars: any = { levelId: 5, cars: [], garages: [] };
  const emptyGarageCars: any = {
    levelId: 6,
    cars: makeSmallLevel(1).cars,
    garages: [{ x: 0, z: 0, rotY: 0, cars: [] }],
  };
  const dup: any = { ...makeSmallLevel(1), levelId: 1 };
  const good2 = makeSmallLevel(7);

  installDefaultBundleLoader({ levels: [good1, badType, badColor, badNaN, emptyCars, emptyGarageCars, dup, good2] });
  const warns: any[] = [];
  const origWarn = console.warn;
  console.warn = (...args: any[]) => warns.push(args);
  try {
    const map = await ConfigLoader.loadAll();
    assert.deepEqual(Array.from(map.keys()).sort((a, b) => a - b), [1, 7]);
    assert.equal(ConfigLoader.levelCount, 2);
    assert.equal(ConfigLoader.getLevel(2), null);
    assert.equal(ConfigLoader.getLevel(3), null);
    assert.equal(ConfigLoader.getLevel(4), null);
    assert.equal(ConfigLoader.getLevel(5), null);
    assert.equal(ConfigLoader.getLevel(6), null);
    assert.equal(ConfigLoader.getLevel(7)!.levelId, 7);
    const allWarns = warns.map((a) => a.join(' ')).join('\n');
    assert.match(allWarns, /非法/);
    assert.ok(warns.length >= 6, '每个非法关卡都应输出 warn');
  } finally {
    console.warn = origWarn;
  }
});

test('顶层结构非法（levels 不是数组）时 loadAll reject', async () => {
  installDefaultBundleLoader({
    overrides: {
      'resources:config/levels': () => new JsonAsset({ json: { version: 1, levels: 'oops' } }),
    },
  });
  await assert.rejects(() => ConfigLoader.loadAll(), /config\/levels 数据非法/);
  assert.equal(ConfigLoader.isLoaded, false);
  assert.equal(ConfigLoader.levelCount, 0);
});

test('全部关卡都非法时 loadAll reject', async () => {
  installDefaultBundleLoader({
    levels: [{ levelId: 1, cars: [{ type: 'Boat', color: 'Blue', x: 0, z: 0, rotY: 0 }], garages: [] }],
  });
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    await assert.rejects(() => ConfigLoader.loadAll(), /没有任何合法关卡/);
  } finally {
    console.warn = origWarn;
  }
});

test('资源缺失时 loadAll reject，错误信息带 resources:config/levels', async () => {
  installDefaultBundleLoader({
    overrides: { 'resources:config/levels': { __error: 'missing file' } },
  });
  await assert.rejects(() => ConfigLoader.loadAll(), /resources:config\/levels/);
});

test('重新加载会替换旧数据', async () => {
  installDefaultBundleLoader({ levels: [makeSmallLevel(1), makeSmallLevel(2)] });
  await ConfigLoader.loadAll();
  assert.deepEqual(ConfigLoader.getAllIds(), [1, 2]);

  // 模拟新配置：重置 mock 与资源缓存后重新加载
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  installDefaultBundleLoader({ levels: [makeSmallLevel(3)] });
  await ConfigLoader.loadAll();
  assert.deepEqual(ConfigLoader.getAllIds(), [3]);
  assert.equal(ConfigLoader.getLevel(1), null);
  assert.equal(ConfigLoader.getLevel(3)!.levelId, 3);
});

test('加载真实 levels.json：100 关全部归一化成功且与源数据一致', async () => {
  installDefaultBundleLoader({ levels: realLevels });
  await ConfigLoader.loadAll();
  assert.equal(ConfigLoader.levelCount, 100);
  assert.deepEqual(ConfigLoader.getAllIds(), Array.from({ length: 100 }, (_, i) => i + 1));
  const lv1 = ConfigLoader.getLevel(1)!;
  assert.equal(lv1.cars.length, 4);
  assert.deepEqual(lv1.cars[0], {
    type: realLevels.levels[0].cars[0].type,
    color: realLevels.levels[0].cars[0].color,
    x: realLevels.levels[0].cars[0].x,
    z: realLevels.levels[0].cars[0].z,
    rotY: realLevels.levels[0].cars[0].rotY,
  });
  let totalGarages = 0;
  for (const id of ConfigLoader.getAllIds()) {
    totalGarages += ConfigLoader.getLevel(id)!.garages.length;
  }
  assert.equal(totalGarages, 275);
});

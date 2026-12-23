// 关卡数据校验：直接读取 assets/resources/config/levels.json（不依赖引擎）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAR_COLORS, CAR_TYPES, isCarColor, isCarType } from '../assets/scripts/game/GameTypes';
import { CAR_SPECS } from '../assets/scripts/game/CarSpecs';
import {
  DEFAULT_LEVEL,
  LEVEL_ORIGIN,
  MAX_LEVEL,
  MAX_VISIBLE_ROLES,
  PARKING_COUNT,
  PARKING_UNLOCK,
  ROAD_BOUNDS,
} from '../assets/scripts/game/GameConstants';

const here = path.dirname(fileURLToPath(import.meta.url));
const levelsPath = path.resolve(here, '..', 'assets', 'resources', 'config', 'levels.json');
const raw = JSON.parse(readFileSync(levelsPath, 'utf8'));

test('levels.json 文件存在且为合法 JSON（version=1）', () => {
  assert.equal(raw.version, 1);
  assert.equal(raw.levelCount, 100);
  assert.ok(Array.isArray(raw.levels));
  assert.equal(raw.levels.length, 100);
});

test('关卡 levelId 1..100 连续且无重复', () => {
  const ids = raw.levels.map((l: any) => l.levelId);
  for (let i = 0; i < 100; i++) {
    assert.equal(ids[i], i + 1, `第 ${i} 项 levelId 应为 ${i + 1}`);
  }
  assert.equal(new Set(ids).size, 100);
});

test('每关至少 1 辆自由车，车型/颜色/坐标均合法', () => {
  for (const level of raw.levels) {
    assert.ok(Array.isArray(level.cars), `关卡 ${level.levelId} cars 应为数组`);
    assert.ok(level.cars.length >= 1, `关卡 ${level.levelId} 至少 1 辆车`);
    for (const car of level.cars) {
      assert.ok(isCarType(car.type), `关卡 ${level.levelId} 车型非法: ${car.type}`);
      assert.ok(isCarColor(car.color), `关卡 ${level.levelId} 颜色非法: ${car.color}`);
      assert.equal(typeof car.x, 'number');
      assert.equal(typeof car.z, 'number');
      assert.equal(typeof car.rotY, 'number');
      assert.ok(Number.isFinite(car.x), `关卡 ${level.levelId} x 非有限数`);
      assert.ok(Number.isFinite(car.z), `关卡 ${level.levelId} z 非有限数`);
      assert.ok(Number.isFinite(car.rotY), `关卡 ${level.levelId} rotY 非有限数`);
    }
  }
});

test('每个车库 cars.length > 0，车库坐标与车配置合法', () => {
  for (const level of raw.levels) {
    assert.ok(Array.isArray(level.garages), `关卡 ${level.levelId} garages 应为数组`);
    for (const garage of level.garages) {
      assert.ok(Number.isFinite(garage.x), `关卡 ${level.levelId} 车库 x 非法`);
      assert.ok(Number.isFinite(garage.z), `关卡 ${level.levelId} 车库 z 非法`);
      assert.ok(Number.isFinite(garage.rotY), `关卡 ${level.levelId} 车库 rotY 非法`);
      assert.ok(Array.isArray(garage.cars) && garage.cars.length > 0, `关卡 ${level.levelId} 车库至少 1 辆车`);
      for (const car of garage.cars) {
        assert.ok(isCarType(car.type), `关卡 ${level.levelId} 车库车型非法: ${car.type}`);
        assert.ok(isCarColor(car.color), `关卡 ${level.levelId} 车库颜色非法: ${car.color}`);
      }
    }
  }
});

test('汇总统计与基准一致：100 关 / 3947 自由车 / 275 车库 / 5322 车库车 / 9269 总数', () => {
  let freeCars = 0;
  let garages = 0;
  let garageCars = 0;
  for (const level of raw.levels) {
    freeCars += level.cars.length;
    garages += level.garages.length;
    for (const g of level.garages) garageCars += g.cars.length;
  }
  assert.equal(freeCars, 3947);
  assert.equal(garages, 275);
  assert.equal(garageCars, 5322);
  assert.equal(freeCars + garageCars, 9269);
});

test('自由车车型分布：Sedan 1864 / Minivan 1396 / Bus 687', () => {
  const dist: Record<string, number> = { Sedan: 0, Bus: 0, Minivan: 0 };
  for (const level of raw.levels) {
    for (const car of level.cars) dist[car.type] = (dist[car.type] || 0) + 1;
  }
  assert.equal(dist.Sedan, 1864);
  assert.equal(dist.Minivan, 1396);
  assert.equal(dist.Bus, 687);
});

test('车型枚举与规格表一致（座位数 / 半长 / 碰撞体 / 预制体名）', () => {
  assert.deepEqual([...CAR_TYPES], ['Sedan', 'Bus', 'Minivan']);
  assert.equal(CAR_COLORS.length, 8);
  assert.deepEqual([...CAR_COLORS], ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink', 'Purple', 'Brown']);
  assert.equal(CAR_SPECS.Sedan.seats, 4);
  assert.equal(CAR_SPECS.Bus.seats, 10);
  assert.equal(CAR_SPECS.Minivan.seats, 6);
  assert.equal(CAR_SPECS.Sedan.halfLen, 1.4);
  assert.equal(CAR_SPECS.Bus.halfLen, 2.0);
  assert.equal(CAR_SPECS.Minivan.halfLen, 1.6);
  for (const t of CAR_TYPES) {
    assert.equal(CAR_SPECS[t].halfWidth, 0.6);
    assert.equal(CAR_SPECS[t].prefab, t);
    assert.equal(CAR_SPECS[t].colliderSize.x, 1.2);
    assert.equal(CAR_SPECS[t].colliderSize.y, 1);
  }
  assert.equal(CAR_SPECS.Sedan.code, 0);
  assert.equal(CAR_SPECS.Bus.code, 1);
  assert.equal(CAR_SPECS.Minivan.code, 2);
});

test('游戏常量与契约一致', () => {
  assert.equal(MAX_VISIBLE_ROLES, 31);
  assert.equal(PARKING_COUNT, 8);
  assert.equal(PARKING_UNLOCK.length, 8);
  assert.deepEqual(PARKING_UNLOCK, ['free', 'free', 'free', 'free', 'share', 'ad', 'ad', 'vip']);
  assert.deepEqual(LEVEL_ORIGIN, { x: 0, z: 15 });
  assert.deepEqual(ROAD_BOUNDS, { minX: -10, maxX: 10, minZ: 3.02 - 15, maxZ: 31.41 - 15 });
  assert.equal(DEFAULT_LEVEL, 1);
  assert.equal(MAX_LEVEL, 100);
});

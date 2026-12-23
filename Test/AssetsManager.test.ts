// AssetsManager：Bundle 预加载缓存、资源加载缓存、失败信息
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as cc from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { getMock, installDefaultBundleLoader, resetMock } from './helpers';

let origWarn: any;

beforeEach(() => {
  resetMock();
  AssetsManager.resetForTest();
  origWarn = console.warn;
});

afterEach(() => {
  console.warn = origWarn;
});

test('preloadBundle 缓存已加载 bundle：重复与并发调用只触发一次 loadBundle', async () => {
  installDefaultBundleLoader();
  const [b1, b2] = await Promise.all([AssetsManager.preloadBundle('UI'), AssetsManager.preloadBundle('UI')]);
  const b3 = await AssetsManager.preloadBundle('UI');
  assert.ok(b1);
  assert.equal(b1, b2);
  assert.equal(b1, b3);
  assert.equal(getMock().loadBundleCalls.filter((n: string) => n === 'UI').length, 1);
  assert.equal(AssetsManager.getBundle('UI'), b1);
});

test('resources 是内置 bundle，不需要调用 assetManager.loadBundle', async () => {
  installDefaultBundleLoader();
  const b = await AssetsManager.preloadBundle('resources');
  assert.equal(b, (cc as any).resources);
  assert.equal(getMock().loadBundleCalls.includes('resources'), false);
  assert.equal(AssetsManager.getBundle('resources'), (cc as any).resources);
});

test('preloadBundles 顺序加载并回调进度 (loaded, total, name)', async () => {
  installDefaultBundleLoader();
  const progress: any[] = [];
  await AssetsManager.preloadBundles(['UI', 'Audio', 'CarColorsCharacter'], (loaded, total, name) => {
    progress.push([loaded, total, name]);
  });
  assert.deepEqual(progress, [
    [1, 3, 'UI'],
    [2, 3, 'Audio'],
    [3, 3, 'CarColorsCharacter'],
  ]);
  assert.ok(AssetsManager.getBundle('Audio'));
  assert.ok(AssetsManager.getBundle('CarColorsCharacter'));
});

test('preloadBundle 加载不存在的 bundle 时 reject，且错误信息带 bundle 名', async () => {
  installDefaultBundleLoader();
  await assert.rejects(() => AssetsManager.preloadBundle('NotExist'), /NotExist/);
  assert.equal(AssetsManager.getBundle('NotExist'), null);
});

test('loadPrefab 返回 Prefab 并缓存：重复加载不重复请求 bundle.load', async () => {
  installDefaultBundleLoader();
  const p1: any = await AssetsManager.loadPrefab('UI', 'HomePage');
  const p2: any = await AssetsManager.loadPrefab('UI', 'HomePage');
  assert.equal(p1, p2);
  assert.ok(p1 instanceof (cc as any).Prefab);
  const uiBundle = getMock().bundles.get('UI');
  assert.equal(uiBundle.loads.filter((l: any) => l.path === 'HomePage').length, 1);
});

test('loadJson 返回解析后的 JSON 内容并缓存', async () => {
  installDefaultBundleLoader();
  const j1 = await AssetsManager.loadJson('resources', 'config/levels');
  const j2 = await AssetsManager.loadJson('resources', 'config/levels');
  assert.equal(j1, j2);
  assert.ok(Array.isArray(j1.levels));
  assert.equal(j1.version, 1);
  const resBundle = getMock().bundles.get('resources');
  assert.equal(resBundle.loads.filter((l: any) => l.path === 'config/levels').length, 1);
});

test('loadAudioClip / loadMaterial 返回对应资源并缓存', async () => {
  installDefaultBundleLoader();
  const clip1: any = await AssetsManager.loadAudioClip('Audio', 'bgm');
  const clip2: any = await AssetsManager.loadAudioClip('Audio', 'bgm');
  assert.equal(clip1, clip2);
  assert.ok(clip1 instanceof (cc as any).AudioClip);
  assert.equal(clip1.name, 'bgm');

  const mat1: any = await AssetsManager.loadMaterial('CarColorsCharacter', 'materials/blue');
  const mat2: any = await AssetsManager.loadMaterial('CarColorsCharacter', 'materials/blue');
  assert.equal(mat1, mat2);
  assert.ok(mat1 instanceof (cc as any).Material);
  assert.equal(mat1._name, 'blue');
});

test('加载不存在的资源 reject，消息包含 bundle:path', async () => {
  installDefaultBundleLoader();
  await assert.rejects(() => AssetsManager.loadPrefab('UI', 'NotExistPage'), /UI:NotExistPage/);
  await assert.rejects(() => AssetsManager.loadAudioClip('Audio', 'nope'), /Audio:nope/);
  await assert.rejects(() => AssetsManager.loadMaterial('CarColorsCharacter', 'materials/none'), /CarColorsCharacter:materials\/none/);
  await assert.rejects(() => AssetsManager.loadPrefab('MissingBundle', 'X'), /MissingBundle/);
});

test('加载失败后不缓存失败结果，可重试成功', async () => {
  installDefaultBundleLoader({
    overrides: {
      'resources:config/levels': { __error: 'temp error' },
    },
  });
  await assert.rejects(() => AssetsManager.loadJson('resources', 'config/levels'), /resources:config\/levels.*temp error/);
  const resBundle = getMock().bundles.get('resources');
  const firstLoads = resBundle.loads.filter((l: any) => l.path === 'config/levels').length;
  assert.equal(firstLoads, 1);

  // 修复资源后再试：应重新触发 bundle.load 并成功
  resBundle.assets.set('config/levels', () => new (cc as any).JsonAsset({ json: { version: 1, levels: [] } }));
  const ok = await AssetsManager.loadJson('resources', 'config/levels');
  assert.deepEqual(ok, { version: 1, levels: [] });
  assert.equal(resBundle.loads.filter((l: any) => l.path === 'config/levels').length, 2);
});

test('resetForTest 清空 bundle 与资源缓存', async () => {
  installDefaultBundleLoader();
  await AssetsManager.preloadBundle('UI');
  await AssetsManager.loadPrefab('UI', 'HomePage');
  assert.ok(AssetsManager.getBundle('UI'));
  AssetsManager.resetForTest();
  assert.equal(AssetsManager.getBundle('UI'), null);
  // 重新加载会再次请求 bundle
  await AssetsManager.preloadBundle('UI');
  assert.equal(getMock().loadBundleCalls.filter((n: string) => n === 'UI').length, 2);
});

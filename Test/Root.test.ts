// Root：启动链（bundles → 配置 → UI → 角色 → 车 → 音频 → 首页），进度与失败提示
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, find, game, Label, ProgressBar } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { Root } from '../assets/scripts/core/Root';
import { UserData } from '../assets/scripts/core/UserData';
import {
  getQuality,
  getQualityTier,
  resetQualityForTest,
  tierFromBenchmark,
} from '../assets/scripts/game/PerfConfig';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { HomePage } from '../assets/scripts/layers/HomePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LoadingLayer } from '../assets/scripts/layers/LoadingLayer';
import { LayerType, UIID, ALL_UI_IDS } from '../assets/scripts/ui/GameUIConfig';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import {
  flushPromises,
  getMock,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  resetMock,
  waitFor,
} from './helpers';

const origWarn = console.warn;
const origError = console.error;
let warns: any[] = [];
let errors: any[] = [];

function resetStatics() {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  GamePage.current = null;
  PlatformManager.resetForTest();
  resetQualityForTest();
  game.frameRate = 60;
}

function setupWithRoot(loaderOpts: Parameters<typeof installDefaultBundleLoader>[0] = {}) {
  resetStatics();
  installDefaultBundleLoader({ levels: [makeSmallLevel(1)], ...loaderOpts });
  const scene = makeScene();
  const sceneNode = scene.getChildByName('Scene');
  const root = sceneNode.addComponent(Root) as Root;
  return { scene, sceneNode, root };
}

beforeEach(() => {
  warns = [];
  errors = [];
  console.warn = (...args: any[]) => warns.push(args);
  console.error = (...args: any[]) => errors.push(args);
});

afterEach(() => {
  console.warn = origWarn;
  console.error = origError;
});

test('start：加载全部资源并进入 HomePage，隐藏加载层、播放 BGM', async () => {
  const { sceneNode, root } = setupWithRoot();
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);

  // 加载层状态
  const loadingNode = find('UI/BundleLoading');
  assert.equal(loadingNode.active, false);
  assert.ok(loadingNode.getComponent(LoadingLayer), 'BundleLoading 应挂有 LoadingLayer');
  assert.equal(find('UI/BundleLoading/ProgressBar').getComponent(ProgressBar).progress, 1);
  assert.equal(find('UI/BundleLoading/Text').getComponent(Label).string, '加载完成');

  // 基础设施初始化
  assert.equal(UserData.isLoaded, true);
  assert.equal(ConfigLoader.isLoaded, true);
  assert.equal(ConfigLoader.levelCount, 1);
  assert.ok(ConfigLoader.getLevel(1));
  const src: any = sceneNode.getComponent(AudioSource);
  assert.ok(src, 'Scene 节点应添加 AudioSource');
  assert.equal(src.loop, true);
  assert.equal(src.playOnAwake, false);
  assert.equal(src.playCalls, 1);
  assert.equal(src.clip, AudioManager.getClip('bgm'));

  // LayerManager 四层与首页
  for (const name of ['LayerUI', 'LayerPopUp', 'LayerDialog', 'LayerNotify']) {
    assert.ok(find('UI/' + name), `应存在 UI/${name}`);
  }
  const home = LayerManager.get(UIID.HomePage);
  assert.ok(home instanceof HomePage);
  assert.equal(home!.node.parent, LayerManager.getLayer(LayerType.UI));

  // bundle 加载顺序
  assert.deepEqual(getMock().loadBundleCalls.slice(0, 4), ['Audio', 'UI', 'CarColorsCharacter', 'CarColorsCars']);

  // 各 bundle 预加载资源次数
  const uiLoads = getMock().bundles.get('UI').loads.map((l: any) => l.path);
  assert.deepEqual([...uiLoads].sort(), [...ALL_UI_IDS].sort());
  assert.equal(getMock().bundles.get('CarColorsCars').loads.length, 4);
  assert.equal(getMock().bundles.get('CarColorsCharacter').loads.length, 9);
  const charPaths = getMock().bundles.get('CarColorsCharacter').loads.map((l: any) => l.path);
  assert.ok(charPaths.indexOf('character_man') >= 0);
  assert.ok(charPaths.indexOf('materials/blue') >= 0);
  assert.ok(charPaths.indexOf('materials/brown') >= 0);
  assert.deepEqual(
    getMock().bundles.get('Audio').loads.map((l: any) => l.path).sort(),
    ['bgm', 'button_ok']
  );
});

test('start：按设备 benchmarkLevel 选画质档（低端 → low：16 角色 / 30fps），预加载与关卡均按低档生效', async () => {
  const { root } = setupWithRoot();
  const pm = PlatformManager.instance;
  (pm as any).getBenchmarkLevel = () => 5;
  try {
    root.start();
    await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
    assert.equal(tierFromBenchmark(5), 'low');
    assert.equal(getQualityTier(), 'low');
    assert.deepEqual(getQuality(), { tier: 'low', maxVisibleRoles: 16, targetFps: 30 });
    assert.equal(game.frameRate, 30, '低档应设置目标帧率 30');
    // 第 1 关 4 车 + 低档 16 角色 = 20 个预热节点
    const pool = find('Scene/BoardPool')!;
    assert.equal(pool.children.length, 4 + 16);
    const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
    assert.ok(gp);
    assert.equal(find('Scene/Roles')!.children.length, 16, '低档同屏角色上限 16');
    assert.equal(find('Scene/BoardPool')!.children.length, 0);
  } finally {
    PlatformManager.resetForTest();
    resetQualityForTest();
    game.frameRate = 60;
  }
});

test('start：默认（无 benchmark 信息）保持 high 画质 60fps', async () => {
  const { root } = setupWithRoot();
  assert.equal(PlatformManager.instance.getBenchmarkLevel(), null);
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(getQualityTier(), 'high');
  assert.equal(game.frameRate, 60);
});

test('start：加载页预热当前存档关卡对象池，随后进入 GamePage 直接复用（池清空、关卡节点齐全）', async () => {
  const { root } = setupWithRoot();
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);

  const pool = find('Scene/BoardPool');
  assert.ok(pool, '加载阶段应创建对象池容器');
  assert.equal(pool.active, false);
  assert.equal(pool.children.length, 4 + 24, '第 1 关应预热 4 辆车 + 24 个角色');

  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  assert.ok(gp);
  assert.equal(find('Scene/BoardPool')!.children.length, 0, '进入关卡应复用全部预热节点');
  assert.equal(find('Scene/Levels')!.children.length, 4);
  assert.equal(find('Scene/Roles')!.children.length, 24);
  assert.equal(gp.getLevelId(), 1);
});

test('start 幂等：重复调用不会重复加载/重复打开首页', async () => {
  const { sceneNode, root } = setupWithRoot();
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  const src: any = sceneNode.getComponent(AudioSource);
  const playBefore = src.playCalls;
  const loadsBefore = getMock().loadBundleCalls.length;

  root.start();
  await flushPromises();
  await flushPromises();

  assert.equal(src.playCalls, playBefore);
  assert.equal(getMock().loadBundleCalls.length, loadsBefore);
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 1);
});

test('bootstrapGame：进度 0→1 单调递增，文案覆盖资源包/关卡配置/UI/角色/车辆/音频', async () => {
  const { root } = setupWithRoot();
  const events: Array<[number, string]> = [];
  await root.bootstrapGame((p: number, text: string) => events.push([p, text]));

  assert.deepEqual(events[0], [0, '资源包 0/4']);
  assert.deepEqual(events[events.length - 1], [1, '加载完成']);
  for (let i = 1; i < events.length; i++) {
    assert.ok(events[i][0] >= events[i - 1][0], `进度不应回退: ${events[i - 1][0]} -> ${events[i][0]}`);
  }
  for (const [p] of events) {
    assert.ok(p >= 0 && p <= 1 && isFinite(p));
  }
  const texts = events.map((e) => e[1]);
  for (const expected of [
    '资源包 0/4',
    '资源包 4/4',
    '加载关卡配置',
    '初始化 UI 0/9',
    '初始化 UI 9/9',
    '加载角色',
    '加载车辆',
    '加载音频',
    '加载完成',
  ]) {
    assert.ok(texts.indexOf(expected) >= 0, `进度文案应包含「${expected}」，实际: ${texts.join(' | ')}`);
  }
  // 加载页内预热当前存档关卡（第 1 关 4 车 + 24 角色）
  assert.ok(
    texts.some((t) => t.indexOf('准备关卡') >= 0),
    `进度文案应包含「准备关卡」，实际: ${texts.join(' | ')}`
  );

  // 已完成后再次调用直接返回，不再回调
  const before = events.length;
  await root.bootstrapGame((p: number, text: string) => events.push([p, text]));
  assert.equal(events.length, before);
});

test('资源加载失败：console.error、文案改为「资源加载失败」、toast 提示，不进入首页', async () => {
  const { root } = setupWithRoot({ overrides: { 'resources:config/levels': { __error: 'boom' } } });
  root.start();
  const textNode = find('UI/BundleLoading/Text');
  await waitFor(() => textNode.getComponent(Label).string === '资源加载失败', 3000);

  assert.ok(errors.length >= 1, '应 console.error 输出错误');
  assert.equal(find('UI/BundleLoading').active, true, '加载层保持显示');
  assert.equal(LayerManager.isOpen(UIID.HomePage), false);
  assert.equal(GamePage.current, null);

  const toastSys = find('UI/ToastSysterm');
  const toastTexts = toastSys.children
    .filter((c: any) => c.active)
    .map((c: any) => c.getChildByPath('bg/Label').getComponent(Label).string);
  assert.ok(toastTexts.indexOf('资源加载失败，请重启') >= 0, `实际 toast: ${toastTexts.join(',')}`);
});

test('性能面板开关：默认关闭不调用 profiler.showStats', async () => {
  const { root } = setupWithRoot();
  assert.equal(root.debugShowProfiler, false);
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(getMock().profilerShowCalls, 0);
  assert.equal(getMock().profilerShowing, false);
});

test('性能面板开关：勾选后启动时调用 profiler.showStats 显示面板', async () => {
  const { root } = setupWithRoot();
  root.debugShowProfiler = true;
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(getMock().profilerShowCalls, 1);
  assert.equal(getMock().profilerShowing, true);
});

test('切后台/回前台：Root 绑定 game hide/show，暂停并恢复 BGM', async () => {
  const { sceneNode, root } = setupWithRoot();
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  const src: any = sceneNode.getComponent(AudioSource);
  assert.equal(src.playing, true);
  const pauseBefore = src.pauseCalls;
  const playBefore = src.playCalls;

  (game as any).emit('game_on_hide');
  assert.equal(src.playing, false);
  assert.equal(src.pauseCalls, pauseBefore + 1);

  (game as any).emit('game_on_show');
  assert.equal(src.playing, true);
  assert.equal(src.playCalls, playBefore + 1);
});

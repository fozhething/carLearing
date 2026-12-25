// GamePage 外壳：leveltext/按钮/弹窗流程/公开接口/胜负事件联动
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, find, Label, Node } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { HomePage } from '../assets/scripts/layers/HomePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { LayerType, UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
  flushPromises,
  getMock,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  resetMock,
  tapButton,
  waitFor,
} from './helpers';

const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

const SINGLE_CAR_LEVEL = {
  levelId: 1,
  cars: [{ type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 }],
  garages: [],
};

async function setup(levels?: any[]) {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  GamePage.current = null;
  PlatformManager.resetForTest();
  delete (globalThis as any).wx;
  installDefaultBundleLoader({ levels: levels || [makeSmallLevel(1), makeSmallLevel(2)] });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();
  return { src };
}

async function openGame(params?: { level?: number }): Promise<{ src: any; gp: GamePage }> {
  const { src } = await setup();
  const gp = (await LayerManager.open(UIID.GamePage, params || { level: 1 })) as GamePage;
  return { src, gp };
}

function toastTexts(): string[] {
  const sys = find('UI/ToastSysterm');
  if (!sys) return [];
  return sys.children
    .filter((c: any) => c.active)
    .map((c: any) => {
      const l = c.getChildByPath('bg/Label');
      return l ? l.getComponent(Label).string : '';
    });
}

function levelText(gp: GamePage): string {
  return gp.getNode('leveltext')!.getComponent(Label).string;
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
});

// ===========================================================================
// 打开与关卡进入
// ===========================================================================
test('打开 GamePage(level=1)：leveltext 显示第1关、模型初始化、chooseTip 隐藏、分析埋点', async () => {
  const { gp, src } = await openGame({ level: 1 });
  assert.ok(gp instanceof GamePage);
  assert.equal(GamePage.current, gp);
  assert.equal(gp.uiId, UIID.GamePage);
  assert.equal(gp.node.parent, LayerManager.getLayer(LayerType.UI));
  assert.equal(levelText(gp), '第1关');
  assert.equal(gp.getNode('chooseTip')!.active, false);
  assert.equal(gp.getLevelId(), 1);

  const m = gp.getModel();
  assert.equal(m.status, 'playing');
  assert.equal(m.levelId, 1);
  assert.equal(m.isPaused, false);
  assert.equal(m.cars.length, makeSmallLevel(1).cars.length);
  assert.equal(m.roleQueue.length, 4 + 4 + 10 + 6);

  assert.equal(src.playCalls, 0, '打开页面不应自动播放 BGM/音效');
  assert.ok(logCap.lines.some((l) => l.indexOf('[Analytics:Mock] level_start') === 0));
});

test('A0：进关构建期间 update 不推进模型（不会提前出车），构建完成后才出车', async () => {
  const garageLevel = {
    levelId: 1,
    cars: [{ type: 'Sedan', color: 'Blue', x: 8, z: 8, rotY: 0 }],
    garages: [{ x: 0, z: 0, rotY: 0, cars: [{ type: 'Sedan', color: 'Blue' }] }],
  };
  await setup([garageLevel]);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const board = gp.getBoard()!;
  const model = gp.getModel();

  let release: (() => void) | null = null;
  const origBuild = board.buildLevel.bind(board);
  (board as any).buildLevel = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  try {
    const p = gp.enterLevel(1);
    assert.equal(model.getCar('g0_0')!.state, 'garage');
    gp.update(0.016);
    gp.update(0.016);
    assert.equal(model.getCar('g0_0')!.state, 'garage', 'buildLevel 尚未完成时不应 tick 出车');
    assert.equal(model.garages[0].busy, false);
    assert.ok(release);
    release!();
    await p;
    // 构建完成后恢复正常 tick：车库射线无阻挡 → 出车（mock tween 同步完成 → board）
    gp.update(0.016);
    assert.equal(model.getCar('g0_0')!.state, 'board');
  } finally {
    (board as any).buildLevel = origBuild;
  }
});

test('不传 level 时使用存档当前关；显式 level 优先于存档', async () => {
  const { src } = await setup();
  UserData.completeLevel(1); // 当前可玩关卡 -> 2
  assert.equal(UserData.data.level, 2);

  const gp1 = (await LayerManager.open(UIID.GamePage)) as GamePage;
  assert.equal(levelText(gp1), '第2关');
  assert.equal(gp1.getLevelId(), 2);

  const gp2 = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  assert.equal(gp2, gp1);
  assert.equal(levelText(gp1), '第1关');
  assert.equal(gp1.getLevelId(), 1);
  assert.ok(src);
});

test('关卡配置不存在：GamePage 自行关闭、返回 null、toast「关卡正在制作中」', async () => {
  const { src } = await setup();
  const comp = await LayerManager.open(UIID.GamePage, { level: 99 });
  assert.equal(comp, null);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(GamePage.current, null);
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 0);
  assert.ok(toastTexts().indexOf('关卡正在制作中') >= 0);
  assert.ok(src);
});

test('复用 GamePage 不会重复绑定按钮（onAdded 再次调用仍只触发一次）', async () => {
  const { src, gp } = await openGame({ level: 1 });
  const again = await LayerManager.open(UIID.GamePage, { level: 2 });
  assert.equal(again, gp);
  assert.equal(levelText(gp), '第2关');
  assert.equal(gp.getLevelId(), 2);
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 1);

  const before = src.oneShotCalls.length;
  tapButton(gp.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(src.oneShotCalls.length, before + 1, '一次点击只播一次音效');
  assert.equal(LayerManager.getLayer(LayerType.PopUp)!.children.length, 1);
});

// ===========================================================================
// 按钮：设置 / 刷新 / 排序 / 直升机
// ===========================================================================
test('设置按钮：暂停 + 打开 SettingPage(fromGame=true)，关闭后恢复', async () => {
  const { src, gp } = await openGame();
  tapButton(gp.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);

  assert.equal(gp.getModel().isPaused, true);
  const setting = LayerManager.get(UIID.SettingPage)!;
  assert.equal(setting.getNode('panel/btn_restart')!.active, true);
  assert.equal(setting.getNode('panel/btn_continue/Label')!.getComponent(Label).string, '继续游戏');
  assert.equal(src.oneShotCalls.length, 1);

  tapButton(setting.node.getChildByPath('panel/btn_close'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(gp.getModel().isPaused, false);
  assert.equal(GamePage.current, gp);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
});

test('刷新/排序/直升机按钮：暂停并打开对应弹窗，关闭按钮恢复暂停', async () => {
  const { src, gp } = await openGame();
  const entries: Array<[string, UIID]> = [
    ['btn_shuaxin', UIID.RefreshPage],
    ['btn_paixu', UIID.SortPage],
    ['btn_xiaochu', UIID.VipPage],
  ];
  let soundCount = 0;
  for (const [btnPath, uiId] of entries) {
    const before = src.oneShotCalls.length;
    tapButton(gp.node.getChildByPath(btnPath));
    await waitFor(() => LayerManager.isOpen(uiId), 2000);
    assert.equal(gp.getModel().isPaused, true, `${uiId} 打开时应暂停`);
    assert.equal(src.oneShotCalls.length, before + 1, `${uiId} 打开应播放一次按钮音效`);
    soundCount++;
    const popup = LayerManager.get(uiId)!;
    assert.equal(popup.node.parent, LayerManager.getLayer(LayerType.PopUp));
    tapButton(popup.node.getChildByPath('btn_close'));
    await waitFor(() => !LayerManager.isOpen(uiId), 2000);
    assert.equal(gp.getModel().isPaused, false, `${uiId} 关闭后应恢复`);
  }
  assert.equal(soundCount, 3);
});

test('暂停状态下点击刷新/排序不会打开工具弹窗', async () => {
  const { gp } = await openGame();
  tapButton(gp.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(gp.getModel().isPaused, true);

  tapButton(gp.node.getChildByPath('btn_shuaxin'));
  tapButton(gp.node.getChildByPath('btn_paixu'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.RefreshPage), false);
  assert.equal(LayerManager.isOpen(UIID.SortPage), false);

  // 关闭设置恢复后可正常打开
  tapButton(LayerManager.get(UIID.SettingPage)!.node.getChildByPath('panel/btn_continue'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage), 2000);
  tapButton(gp.node.getChildByPath('btn_shuaxin'));
  await waitFor(() => LayerManager.isOpen(UIID.RefreshPage), 2000);
});

test('VIP 车位已被占用时点击直升机：toast「VIP车位占用」，不打开 VipPage、不暂停', async () => {
  const { src, gp } = await openGame();
  const m = gp.getModel();
  assert.equal(m.startHelicopter('c0'), true);
  const before = src.oneShotCalls.length;

  tapButton(gp.node.getChildByPath('btn_xiaochu'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.VipPage), false);
  assert.equal(m.isPaused, false);
  assert.equal(src.oneShotCalls.length, before, '车位占用提示不应播放按钮音效');
  assert.ok(toastTexts().indexOf('VIP车位占用') >= 0);
});

test('刷新道具：广告成功 → 重排颜色并恢复游戏、关闭弹窗；广告失败 → toast 且保持弹窗与暂停', async () => {
  const { gp } = await openGame();
  PlatformManager.instance.setMockResult(false);
  tapButton(gp.node.getChildByPath('btn_shuaxin'));
  await waitFor(() => LayerManager.isOpen(UIID.RefreshPage), 2000);
  const popup = LayerManager.get(UIID.RefreshPage)!;

  tapButton(popup.node.getChildByPath('btn_bg2'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.RefreshPage), true, '广告失败弹窗保持打开');
  assert.equal(gp.getModel().isPaused, true, '广告失败保持暂停');
  assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);

  PlatformManager.instance.setMockResult(true);
  assert.doesNotThrow(() => tapButton(popup.node.getChildByPath('btn_bg2')));
  await waitFor(() => !LayerManager.isOpen(UIID.RefreshPage), 2000);
  assert.equal(gp.getModel().isPaused, false);
  assert.ok(logCap.lines.some((l) => l.indexOf('[PlatformManager:Mock] showVideoAd') === 0));
});

test('排序道具：广告成功 → 重排队列、关闭弹窗并恢复', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  const before = m.roleQueue.slice();
  tapButton(gp.node.getChildByPath('btn_paixu'));
  await waitFor(() => LayerManager.isOpen(UIID.SortPage), 2000);
  const popup = LayerManager.get(UIID.SortPage)!;
  tapButton(popup.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.SortPage), 2000);
  assert.equal(m.isPaused, false);
  // 多重集不变
  assert.deepEqual(m.roleQueue.slice().sort(), before.slice().sort());
});

test('直升机道具：广告成功 → 关闭 VipPage、显示 chooseTip、保持暂停并进入选车状态', async () => {
  const { gp } = await openGame();
  tapButton(gp.node.getChildByPath('btn_xiaochu'));
  await waitFor(() => LayerManager.isOpen(UIID.VipPage), 2000);
  const popup = LayerManager.get(UIID.VipPage)!;

  tapButton(popup.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.VipPage), 2000);
  assert.equal(gp.getModel().isPaused, true, '选车状态保持暂停');
  assert.equal(gp.getNode('chooseTip')!.active, true);
  assert.equal(gp.isChoosingVip(), true);
});

// ===========================================================================
// 公开方法
// ===========================================================================
test('公开方法：setPaused / getLevelId / getModel / unlockParking / beginChooseVipTarget', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  assert.equal(gp.getModel(), m);
  assert.equal(gp.getLevelId(), 1);

  gp.setPaused(true);
  assert.equal(m.isPaused, true);
  gp.setPaused(false);
  assert.equal(m.isPaused, false);

  assert.equal(gp.unlockParking(4, 'ad'), false);
  assert.equal(gp.unlockParking(4, 'share'), true);
  assert.equal(m.parkings[4].state, 'empty');
  assert.equal(gp.unlockParking(4, 'share'), false);

  gp.beginChooseVipTarget();
  assert.equal(gp.getNode('chooseTip')!.active, true);
  assert.equal(gp.isChoosingVip(), true);
});

test('restartLevel：关闭结算/工具弹窗并重置当前关（车、队列、文案）', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  // 找一辆与当前队首同色且可移动的 board 车（剥离顺序下队首颜色随关卡布局变化）
  const frontColor = m.roleQueue[0];
  const targetCar = m.cars.find((c) => c.state === 'board' && c.color === frontColor);
  assert.ok(targetCar, '应存在与队首同色的 board 车');
  const targetId = targetCar.id;
  assert.equal(m.handleCarTap(targetId).kind, 'move');
  m.finishCarMove(targetId);
  const boarded = m.processBoarding();
  assert.equal(boarded.kind, 'boarded');
  assert.equal(m.getCar(targetId)!.state, 'parked');
  assert.equal(m.getCar(targetId)!.roleNum, 1);

  await LayerManager.open(UIID.SuccessPage, { levelId: 1 });
  await LayerManager.open(UIID.FailPage, { levelId: 1 });
  await LayerManager.open(UIID.RevivePage, { levelId: 1 });

  const ok = await gp.restartLevel();
  assert.equal(ok, true);
  assert.equal(LayerManager.isOpen(UIID.SuccessPage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), false);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);

  assert.equal(m.status, 'playing');
  assert.equal(m.levelId, 1);
  for (const c of m.cars) {
    assert.equal(c.state, 'board');
    assert.equal(c.roleNum, 0);
    assert.equal(c.parkingIndex, -1);
  }
  assert.equal(m.roleQueue.length, 24);
  assert.equal(levelText(gp), '第1关');
  assert.equal(gp.getLevelId(), 1);
});

test('enterNextLevel：通关存档推进后进入下一关并关闭 SuccessPage', async () => {
  const { gp } = await openGame({ level: 1 });
  UserData.completeLevel(1); // 当前可玩关卡 -> 2
  await LayerManager.open(UIID.SuccessPage, { levelId: 1 });

  const ok = await gp.enterNextLevel();
  assert.equal(ok, true);
  assert.equal(LayerManager.isOpen(UIID.SuccessPage), false);
  assert.equal(gp.getLevelId(), 2);
  assert.equal(gp.getModel().levelId, 2);
  assert.equal(levelText(gp), '第2关');
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
});

test('enterNextLevel：第 100 关通关后（level=101）提示「关卡正在制作中」并回首页', async () => {
  const { gp } = await openGame({ level: 1 });
  UserData.completeLevel(100);
  assert.equal(UserData.data.level, 101);

  const ok = await gp.enterNextLevel();
  assert.equal(ok, false);
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 2000);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(GamePage.current, null);
  assert.ok(toastTexts().indexOf('关卡正在制作中') >= 0);
  assert.ok(LayerManager.get(UIID.HomePage) instanceof HomePage);
});

test('reviveFromFail：仅 fail 状态可复活，成功回 playing 并恢复暂停', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  assert.equal(gp.reviveFromFail(), false);

  assert.equal(m.settleFail('manual'), true);
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  gp.setPaused(true);

  assert.equal(gp.reviveFromFail(), true);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.equal(gp.reviveFromFail(), false);
});

test('applyRefreshColors / applySortRoles：执行模型道具并恢复暂停', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  gp.setPaused(true);
  gp.applyRefreshColors();
  assert.equal(m.isPaused, false);
  // 同车型颜色多重集不变
  const before = m.roleQueue.slice();
  gp.setPaused(true);
  gp.applySortRoles();
  assert.equal(m.isPaused, false);
  assert.deepEqual(m.roleQueue.slice().sort(), before.slice().sort());
});

test('update(dt) 驱动 model.tick 与车库出车表现（受控 tween：出车动画结束后 finishDispense）', async () => {
  const { src } = await setup([makeSmallLevel(1, { garages: true })]);
  assert.ok(src);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();
  assert.equal(m.garages.length, 1);
  assert.equal(m.garages[0].busy, false);

  getMock().tweenManual = true;
  gp.update(1 / 60);
  assert.equal(m.garages[0].busy, true);
  assert.equal(m.getCar('g0_0')!.state, 'dispensing');

  // 播放受控出车动画 → 结束回调 finishDispense → 车进入场上（board）
  getMock().flushTweens();
  assert.equal(m.garages[0].busy, false);
  assert.equal(m.getCar('g0_0')!.state, 'board');
});

// ===========================================================================
// 胜负事件联动
// ===========================================================================
test('LEVEL_WIN：关闭复活/失败弹窗、推进存档、埋点、打开 SuccessPage；下一关按钮进入第 2 关', async () => {
  await setup([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  const page = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = page.getModel();

  // 预置冲突弹窗
  await LayerManager.open(UIID.FailPage, { levelId: 1 });
  await LayerManager.open(UIID.RevivePage, { levelId: 1 });
  assert.equal(LayerManager.isOpen(UIID.FailPage), true);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), true);

  logCap.lines.length = 0;
  assert.equal(m.handleCarTap('c0').kind, 'move');
  assert.equal(m.finishCarMove('c0'), true);
  for (let i = 0; i < 4; i++) assert.equal(m.processBoarding().kind, 'boarded');
  assert.equal(m.finishCarExit('c0'), true);
  assert.equal(m.status, 'win');

  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
  assert.equal(LayerManager.isOpen(UIID.FailPage), false);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);
  assert.equal(UserData.data.level, 2, '存档进度应推进到第 2 关');
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);
  assert.ok(logCap.lines.some((l) => l.indexOf('[Analytics:Mock] level_finish') === 0 && l.indexOf('"result":"win"') >= 0));
  assert.ok(logCap.lines.some((l) => l.indexOf('[Analytics:Mock] level_finish') === 0 && l.indexOf('"level":1') >= 0));

  // SuccessPage「下一关」
  const success = LayerManager.get(UIID.SuccessPage)!;
  tapButton(success.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.SuccessPage), 2000);
  await waitFor(() => page.getLevelId() === 2, 2000);
  assert.equal(levelText(page), '第2关');
  assert.equal(page.getModel().levelId, 2);
  assert.equal(page.getModel().status, 'playing');
});

test('SuccessPage 返回按钮：关闭 GamePage 与 SuccessPage 并打开首页', async () => {
  const { src } = await setup([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  assert.ok(src);
  const page = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = page.getModel();
  m.handleCarTap('c0');
  m.finishCarMove('c0');
  for (let i = 0; i < 4; i++) m.processBoarding();
  m.finishCarExit('c0');
  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);

  const success = LayerManager.get(UIID.SuccessPage)!;
  tapButton(success.node.getChildByPath('btn_bg1'));
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 2000);
  assert.equal(LayerManager.isOpen(UIID.SuccessPage), false);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(GamePage.current, null);
});

test('LEVEL_FAIL：关闭冲突弹窗、埋点、打开 RevivePage；关闭复活页进入 FailPage；重玩重置本关；返回回首页', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();

  // 打开刷新弹窗造成“冲突弹窗”
  tapButton(gp.node.getChildByPath('btn_shuaxin'));
  await waitFor(() => LayerManager.isOpen(UIID.RefreshPage), 2000);
  logCap.lines.length = 0;

  assert.equal(m.settleFail('no-car-no-slot'), true);
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);

  assert.equal(LayerManager.isOpen(UIID.RefreshPage), false, '失败时应关闭冲突工具弹窗');
  assert.equal(m.status, 'fail');
  assert.ok(logCap.lines.some((l) => l.indexOf('[Analytics:Mock] level_finish') === 0 && l.indexOf('"result":"fail"') >= 0));

  // RevivePage 关闭 → FailPage
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), true);

  // FailPage 重玩 → 重新 enterLevel(1)
  m.handleCarTap('c0');
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.FailPage), 2000);
  await waitFor(() => m.status === 'playing', 2000);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
  assert.equal(GamePage.current, gp);
  assert.equal(gp.getLevelId(), 1);
  assert.equal(levelText(gp), '第1关');
  for (const c of m.cars) assert.equal(c.state, 'board');
  assert.equal(m.roleQueue.length, 24);

  // 再次失败 → 关闭复活页 → FailPage 返回 → 首页
  assert.equal(m.settleFail('again'), true);
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg1'));
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 2000);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), false);
  assert.equal(GamePage.current, null);
});

test('RevivePage：广告失败 toast 并保持；广告成功复活并关闭弹窗', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  m.settleFail('manual');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  const revive = LayerManager.get(UIID.RevivePage)!;

  PlatformManager.instance.setMockResult(false);
  tapButton(revive.node.getChildByPath('btn_bg2'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.RevivePage), true);
  assert.equal(m.status, 'fail');
  assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);

  PlatformManager.instance.setMockResult(true);
  tapButton(revive.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.equal(GamePage.current, gp);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
});

test('关闭 GamePage 后：current 清空、取消事件监听（再次 LEVEL_FAIL 不再弹复活页）', async () => {
  const { gp } = await openGame();
  const m = gp.getModel();
  LayerManager.close(UIID.GamePage);
  assert.equal(GamePage.current, null);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);

  // 模型仍可发出事件，但 GamePage 不应再响应
  m.settleFail('after-close');
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);
});

// Progress：关卡胜利推进存档（只一次）、失败/重开不推进、跨重载恢复、第 100 关溢出回首页
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, find, Label, Node } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { GameEvent } from '../assets/scripts/core/GameEvents';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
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

const SINGLE_CAR_LEVEL_100 = {
  levelId: 100,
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
  installDefaultBundleLoader({ levels: levels || [SINGLE_CAR_LEVEL, makeSmallLevel(2)] });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();
  return { src };
}

function levelText(gp: GamePage): string {
  return gp.getNode('leveltext')!.getComponent(Label).string;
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

/** 单蓝车直接通关（模型层，同步触发事件） */
function winSingleCar(model: any): void {
  assert.equal(model.handleCarTap('c0').kind, 'move');
  assert.equal(model.finishCarMove('c0'), true);
  for (let i = 0; i < 4; i++) assert.equal(model.processBoarding().kind, 'boarded');
  assert.equal(model.finishCarExit('c0'), true);
  assert.equal(model.status, 'win');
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
test('LEVEL_WIN 推进存档且 completeLevel 只调用一次；SuccessPage「下一关」不再自增', async () => {
  await setup();
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();

  let completeCalls = 0;
  const origComplete = (UserData as any).completeLevel;
  (UserData as any).completeLevel = (cleared: number) => {
    completeCalls++;
    origComplete(cleared);
  };
  const progressEvents: any[] = [];
  EventManager.on(GameEvent.LEVEL_PROGRESS_CHANGED, (p: any) => progressEvents.push(p));

  try {
    assert.equal(UserData.data.level, 1);
    logCap.lines.length = 0;
    winSingleCar(m);
    await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);

    assert.equal(completeCalls, 1, 'completeLevel 只调用一次');
    assert.equal(UserData.data.level, 2);
    assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);
    assert.equal(progressEvents.length, 1);
    assert.deepEqual(progressEvents[0], { level: 2 });
    assert.equal(
      logCap.lines.filter((l) => l.indexOf('[Analytics:Mock] level_finish') === 0).length,
      1,
      'level_finish(win) 只上报一次'
    );
    assert.equal(m.settleWin(), null, '已结算后不允许重复结算');

    // SuccessPage 下一关：进入第 2 关，但不会再次推进存档
    tapButton(LayerManager.get(UIID.SuccessPage)!.node.getChildByPath('btn_bg2'));
    await waitFor(() => gp.getLevelId() === 2 && gp.getModel().levelId === 2, 3000);
    assert.equal(completeCalls, 1);
    assert.equal(UserData.data.level, 2, '进入下一关不应把进度推到 3');
    assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);
    assert.equal(levelText(gp), '第2关');
    assert.equal(progressEvents.length, 1);
  } finally {
    (UserData as any).completeLevel = origComplete;
  }
});

test('失败与重开不推进存档；复活后通关才推进一次', async () => {
  await setup();
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();

  let completeCalls = 0;
  const origComplete = (UserData as any).completeLevel;
  (UserData as any).completeLevel = (cleared: number) => {
    completeCalls++;
    origComplete(cleared);
  };

  try {
    // 失败
    assert.equal(m.settleFail('manual'), true);
    await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
    assert.equal(completeCalls, 0);
    assert.equal(UserData.data.level, 1);
    assert.equal((StorageManager.getJSON<any>(StorageManager.SAVE_KEY, { level: 1 }) || { level: 1 }).level, 1);

    // 关闭复活页 → 失败页 → 重玩（不推进进度）
    tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
    await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
    tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg2'));
    await waitFor(() => m.status === 'playing' && !LayerManager.isOpen(UIID.FailPage), 3000);
    assert.equal(completeCalls, 0);
    assert.equal(UserData.data.level, 1);
    assert.equal(m.roleQueue.length, 4);

    // 再次失败 → 广告复活 → 通关
    assert.equal(m.settleFail('again'), true);
    await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
    const revive = LayerManager.get(UIID.RevivePage)!;
    tapButton(revive.node.getChildByPath('btn_bg2'));
    await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
    assert.equal(m.status, 'playing');
    assert.equal(completeCalls, 0, '复活本身不推进进度');

    winSingleCar(m);
    await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
    assert.equal(completeCalls, 1);
    assert.equal(UserData.data.level, 2);
  } finally {
    (UserData as any).completeLevel = origComplete;
  }
});

test('通关后模拟重启：UserData 从存储恢复关卡，重新打开 GamePage 从新关卡开始', async () => {
  await setup();
  let gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  winSingleCar(gp.getModel());
  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
  assert.equal(UserData.data.level, 2);

  // 模拟重启：清空内存，仅保留存储
  UserData.resetForTest();
  assert.equal(UserData.isLoaded, false);
  const reloaded = UserData.load();
  assert.equal(reloaded.level, 2);

  // 关闭旧 GamePage 后不传关卡打开：应读取存档关卡 2
  LayerManager.close(UIID.GamePage);
  assert.equal(GamePage.current, null);
  gp = (await LayerManager.open(UIID.GamePage)) as GamePage;
  assert.equal(gp.getLevelId(), 2);
  assert.equal(gp.getModel().levelId, 2);
  assert.equal(levelText(gp), '第2关');
});

test('第 100 关通关后 level=101；下一关提示「关卡正在制作中」并关闭 GamePage 回首页', async () => {
  await setup([SINGLE_CAR_LEVEL_100]);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 100 })) as GamePage;
  const m = gp.getModel();
  winSingleCar(m);
  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
  assert.equal(UserData.data.level, 101);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 101);

  tapButton(LayerManager.get(UIID.SuccessPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(LayerManager.isOpen(UIID.SuccessPage), false);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(GamePage.current, null);
  assert.equal(UserData.data.level, 101);
  assert.ok(toastTexts().indexOf('关卡正在制作中') >= 0);
});

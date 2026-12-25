// Hardening：重复结算/失败事件去重、过期广告回调安全、并发 enterLevel token、销毁节点安全、wx 广告缺 show 兜底
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, EventTouch, find, Input, input, Label, Node, sys, Vec3 } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { GameEvent } from '../assets/scripts/core/GameEvents';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { UserData } from '../assets/scripts/core/UserData';
import { ParkingsView } from '../assets/scripts/game/ParkingsView';
import { RoleLine } from '../assets/scripts/game/RoleLine';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { AD_UNIT_IDS } from '../assets/scripts/platform/PlatformConfig';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { UIID } from '../assets/scripts/ui/GameUIConfig';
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

const originalPlatform = (sys as any).platform;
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

function toastTexts(): string[] {
  const sysNode = find('UI/ToastSysterm');
  if (!sysNode) return [];
  return sysNode.children
    .filter((c: any) => c.active)
    .map((c: any) => {
      const l = c.getChildByPath('bg/Label');
      return l ? l.getComponent(Label).string : '';
    });
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
  (sys as any).platform = originalPlatform;
  delete (globalThis as any).wx;
});

// ===========================================================================
// 重复结算 / 失败事件去重
// ===========================================================================
test('重复 LEVEL_WIN 事件：只结算一次（completeLevel / 埋点 / SuccessPage 不重复）', async () => {
  await setup([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  assert.ok(gp);

  let completeCalls = 0;
  const origComplete = (UserData as any).completeLevel;
  (UserData as any).completeLevel = (cleared: number) => {
    completeCalls++;
    origComplete(cleared);
  };

  try {
    logCap.lines.length = 0;
    EventManager.emit(GameEvent.LEVEL_WIN, { levelId: 1 });
    EventManager.emit(GameEvent.LEVEL_WIN, { levelId: 1 });
    await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
    await flushPromises();

    assert.equal(completeCalls, 1, 'completeLevel 只调用一次');
    assert.equal(UserData.data.level, 2);
    assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);
    assert.equal(
      logCap.lines.filter((l) => l.indexOf('[Analytics:Mock] level_finish') === 0).length,
      1,
      'level_finish(win) 只上报一次'
    );
  } finally {
    (UserData as any).completeLevel = origComplete;
  }
});

test('重复 LEVEL_FAIL 事件去重；复活后再次失败可再次进入复活流程', async () => {
  await setup();
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();

  logCap.lines.length = 0;
  assert.equal(m.settleFail('manual'), true);
  EventManager.emit(GameEvent.LEVEL_FAIL, { levelId: 1, reason: 'dup' });
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  await flushPromises();
  assert.equal(
    logCap.lines.filter((l) => l.indexOf('[Analytics:Mock] level_finish') === 0 && l.indexOf('"result":"fail"') >= 0)
      .length,
    1,
    '失败埋点只上报一次'
  );

  // 广告复活 → 重置失败已处理标记
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(m.status, 'playing');

  // 再次失败应再次打开复活页并上报一次
  logCap.lines.length = 0;
  assert.equal(m.settleFail('again'), true);
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  await flushPromises();
  assert.equal(
    logCap.lines.filter((l) => l.indexOf('[Analytics:Mock] level_finish') === 0 && l.indexOf('"result":"fail"') >= 0)
      .length,
    1
  );
});

// ===========================================================================
// 过期广告回调安全
// ===========================================================================
test('过期 RefreshPage 广告回调：弹窗/页面销毁后回调不抛错、不关闭/不影响新 GamePage', async () => {
  await setup([makeSmallLevel(1), makeSmallLevel(2)]);
  let captured: any = null;
  const pm = PlatformManager.instance;
  (pm as any).showVideoAd = (ok: any, fail: any) => {
    captured = { ok, fail };
  };

  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  tapButton(gp.node.getChildByPath('btn_shuaxin'));
  await waitFor(() => LayerManager.isOpen(UIID.RefreshPage), 2000);
  const popup = LayerManager.get(UIID.RefreshPage)!;
  tapButton(popup.node.getChildByPath('btn_bg2'));
  assert.ok(captured && typeof captured.ok === 'function');

  // 弹窗与页面都已关闭，重新打开第 2 关
  LayerManager.close(UIID.RefreshPage);
  LayerManager.close(UIID.GamePage);
  const gp2 = (await LayerManager.open(UIID.GamePage, { level: 2 })) as GamePage;
  const m2 = gp2.getModel();
  const colors2 = m2.cars.map((c) => c.color);
  const queue2 = m2.roleQueue.slice();

  assert.doesNotThrow(() => captured.ok());
  assert.doesNotThrow(() => captured.fail(new Error('late fail')));
  assert.equal(GamePage.current, gp2, '过期回调不应改变当前页面');
  assert.equal(LayerManager.isOpen(UIID.RefreshPage), false);
  assert.deepEqual(m2.cars.map((c) => c.color), colors2, '不应影响新关卡车色');
  assert.deepEqual(m2.roleQueue, queue2, '不应影响新关卡队列');
  assert.equal(toastTexts().indexOf('视频播放未完成！'), -1, '已销毁弹窗不再弹 toast');
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

test('过期车位广告解锁回调：GamePage 销毁后回调不影响新 GamePage 车位状态', async () => {
  await setup([makeSmallLevel(1), makeSmallLevel(2)]);
  let captured: any = null;
  const pm = PlatformManager.instance;
  (pm as any).showVideoAd = (ok: any, fail: any) => {
    captured = { ok, fail };
  };

  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const oldModel = gp.getModel();
  const anchor = gp.getBoard()!.getParkingsView().getAnchorWorldPos(5);
  getMock().cameraRay = { origin: { x: anchor.x, y: 5, z: anchor.z }, direction: { x: 0, y: -1, z: 0 }, enabled: true };
  input.emit(Input.EventType.TOUCH_START, new (EventTouch as any)(10, 10));
  assert.ok(captured, '点击 5 号锁车位应请求广告');

  LayerManager.close(UIID.GamePage);
  const gp2 = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const newModel = gp2.getModel();
  assert.notEqual(newModel, oldModel);

  assert.doesNotThrow(() => captured.ok());
  assert.doesNotThrow(() => captured.fail(new Error('late fail')));
  assert.equal(newModel.parkings[5].state, 'locked', '旧回调不应解锁新局车位');
  assert.equal(oldModel.parkings[5].state, 'locked', '旧回调也不应修改已销毁模型');
  assert.equal(find('Scene/Parkings')!.children[5].name, 'lock');
  assert.equal(toastTexts().indexOf('视频播放未完成！'), -1);
});

// ===========================================================================
// 并发 enterLevel token
// ===========================================================================
test('并发 enterLevel：旧请求被 token 丢弃，最终只保留最后一次关卡', async () => {
  await setup([makeSmallLevel(1), makeSmallLevel(2)]);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;

  const p1 = gp.enterLevel(2);
  const p2 = gp.enterLevel(1);
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(r2, true, '最后一次 enterLevel 成功');
  assert.equal(r1, false, '过期 enterLevel 应返回 false');
  assert.equal(gp.getLevelId(), 1);
  assert.equal(gp.getModel().levelId, 1);
  assert.equal(gp.getNode('leveltext')!.getComponent(Label).string, '第1关');
  assert.equal(gp.getModel().status, 'playing');
  assert.equal(gp.getModel().cars.length, makeSmallLevel(1).cars.length);
  await flushPromises();
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

// ===========================================================================
// 销毁节点安全
// ===========================================================================
test('销毁节点后的安全访问：RoleLine 队首被销毁、ParkingsView 车位节点被销毁不崩溃', async () => {
  await setup([makeSmallLevel(1)]);

  const rolesRoot = find('Scene/Roles')!;
  const line = new RoleLine({
    rolesRoot,
    spawnRole: () => new Node('role'),
  });
  line.sync(['Blue', 'Green'] as any);
  assert.equal(line.count, 2);
  const front = line.getFrontNode()!;
  front.destroy();

  assert.doesNotThrow(() => line.update(1));
  const consumed = line.consumeFront();
  assert.ok(consumed);
  assert.equal(consumed!.isValid, false);
  assert.doesNotThrow(() => line.update(1));
  assert.doesNotThrow(() => line.clear());

  const pv = new ParkingsView();
  pv.bind(find('Scene/Parkings'));
  const slot2 = pv.getSlotNode(2)!;
  slot2.destroy();
  assert.doesNotThrow(() => pv.setState(2, 'inuse'));
  assert.doesNotThrow(() => pv.resetAll());
  const anchor = pv.getAnchorWorldPos(2);
  assert.deepEqual([anchor.x, anchor.y, anchor.z], [0, 0, 0]);
  assert.doesNotThrow(() => pv.addCarNode(2, new Node('car')));
  assert.doesNotThrow(() => pv.removeCarNode(2, new Node('car')));
  await flushPromises();
});

// ===========================================================================
// wx 广告对象异常兜底
// ===========================================================================
test('微信广告对象缺少 show()：回调 onFail 不挂起', () => {
  resetMock();
  PlatformManager.resetForTest();
  UserData.resetForTest();
  UserData.load();
  const origWechatAd = AD_UNIT_IDS.wechat;
  AD_UNIT_IDS.wechat = 'test-wechat-rewarded-ad';
  (sys as any).platform = 'WECHAT_GAME';
  (globalThis as any).wx = {
    createRewardedVideoAd() {
      return { onClose() {}, load() { return Promise.resolve(); } };
    },
  };
  try {
    const pm = PlatformManager.instance;
    pm.init();
    assert.equal(pm.mockMode, false);
    let ok = 0;
    let fail = 0;
    pm.showVideoAd(() => ok++, () => fail++);
    assert.equal(ok, 0);
    assert.equal(fail, 1);
  } finally {
    AD_UNIT_IDS.wechat = origWechatAd;
    PlatformManager.resetForTest();
    delete (globalThis as any).wx;
  }
});

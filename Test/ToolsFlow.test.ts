// ToolsFlow：暂停/恢复输入护栏、刷新颜色、排序队列、直升机选车/占用/取消、车位分享与广告解锁
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, EventTouch, find, Input, input, Label, Node, Vec3 } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
  flushPromises,
  getMock,
  installDefaultBundleLoader,
  makeScene,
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

const REFRESH_LEVEL = {
  levelId: 1,
  cars: [
    { type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Green', x: -5, z: 0, rotY: 0 },
  ],
  garages: [],
};

const SORT_LEVEL = {
  levelId: 1,
  cars: [
    { type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Green', x: -5, z: 0, rotY: 0 },
  ],
  garages: [],
};

interface SetupOptions {
  rng?: () => number;
}

async function setup(levels: any[], options: SetupOptions = {}) {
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
  installDefaultBundleLoader({ levels });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();

  const origRandom = Math.random;
  if (options.rng) Math.random = options.rng;
  let gp: GamePage;
  try {
    gp = (await LayerManager.open(UIID.GamePage, { level: levels[0].levelId || 1 })) as GamePage;
  } finally {
    if (options.rng) Math.random = origRandom;
  }
  return { src, gp, board: gp.getBoard()!, model: gp.getModel() };
}

function touchStart(x = 10, y = 10): void {
  input.emit(Input.EventType.TOUCH_START, new (EventTouch as any)(x, y));
}

function aimAt(x: number, z: number): void {
  getMock().cameraRay = { origin: { x, y: 5, z }, direction: { x: 0, y: -1, z: 0 }, enabled: true };
}

/** 场上普通模式点车：相机射线瞄准车辆世界坐标（纯数学点选） */
function tapCar(carId: string, board: any): void {
  const carNode = board.getCarNode(carId);
  assert.ok(carNode, `找不到车节点 ${carId}`);
  const wp = carNode.getWorldPosition();
  aimAt(wp.x, wp.z);
  touchStart();
}

/** 选直升机目标模式点车：同样瞄准车辆世界坐标 */
function tapCarInChoose(carId: string, board: any): void {
  tapCar(carId, board);
}

/** 点车位中心：按 8 个车位贴图锚点的世界坐标瞄准 */
function tapParking(index: number): void {
  const sprite = find('Scene/Parkings')!.children[index].children[0];
  const wp = sprite.getWorldPosition();
  aimAt(wp.x, wp.z);
  touchStart();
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
// 刷新道具
// ===========================================================================
test('刷新道具：暂停 → 广告 → 同车型车色交换、颜色只应用一次、模型/表现节点同步、恢复游戏', async () => {
  const { gp, board, model } = await setup([REFRESH_LEVEL], { rng: () => 0 });
  assert.equal(model.getCar('c0')!.color, 'Blue');
  assert.equal(model.getCar('c1')!.color, 'Green');
  const queueBefore = model.roleQueue.slice();

  let applyCalls = 0;
  let lastChanges: any = null;
  const origApply = (board as any).applyCarColors.bind(board);
  (board as any).applyCarColors = (changes: any) => {
    applyCalls++;
    lastChanges = changes;
    origApply(changes);
  };

  logCap.lines.length = 0;
  tapButton(gp.node.getChildByPath('btn_shuaxin'));
  await waitFor(() => LayerManager.isOpen(UIID.RefreshPage), 2000);
  assert.equal(model.isPaused, true);

  tapButton(LayerManager.get(UIID.RefreshPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.RefreshPage), 2000);

  assert.equal(model.isPaused, false);
  assert.equal(model.getCar('c0')!.color, 'Green');
  assert.equal(model.getCar('c1')!.color, 'Blue');
  assert.equal(applyCalls, 1, '车色只通过事件应用一次');
  assert.ok(lastChanges && lastChanges.length === 2);

  // 车模颜色节点切换
  const view0 = board.getCarView('c0')!;
  assert.equal(view0.color, 'Green');
  const node0 = board.getCarNode('c0')!;
  assert.equal(node0.getChildByPath('Meshs/Green')!.active, true);
  assert.equal(node0.getChildByPath('Meshs/Blue')!.active, false);
  assert.equal(node0.getChildByPath('Meshs/Green/top')!.active, true);

  // 队列不变（刷新只洗场上同车型车色）
  assert.deepEqual(model.roleQueue, queueBefore);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"refresh"}') >= 0);
  void gp;
});

// ===========================================================================
// 排序道具
// ===========================================================================
test('排序道具：暂停 → 广告 → 已停车蓝车需求前置到队列首、多重集不变、角色线同步一次、恢复游戏', async () => {
  const { gp, board, model } = await setup([SORT_LEVEL]);
  const queueBefore = model.roleQueue.slice();
  assert.equal(queueBefore[0], 'Green', '初始队首为 Green（队列倒序）');

  // 先将 Blue 车停入 0 号车位（未上客）
  assert.equal(model.handleCarTap('c0').kind, 'move');
  assert.equal(model.finishCarMove('c0'), true);
  gp.setPaused(true); // 模拟已打开工具弹窗前暂停：避免停进后的自动上客
  assert.equal(model.parkings[0].state, 'inuse');
  assert.equal(model.getCar('c0')!.roleNum, 0);

  let refreshCalls = 0;
  const origRefresh = board.refreshRoles.bind(board);
  (board as any).refreshRoles = (q: any) => {
    refreshCalls++;
    origRefresh(q);
  };

  logCap.lines.length = 0;
  // 直接打开排序弹窗模拟已暂停状态（tap btn_paixu 在暂停时会被 _canOpenTool 拦截）
  await LayerManager.open(UIID.SortPage);
  const popup = LayerManager.get(UIID.SortPage)!;
  tapButton(popup.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.SortPage), 2000);

  assert.equal(model.isPaused, false, '使用排序后恢复游戏');
  assert.equal(model.roleQueue[0], 'Blue', '排序后队列首应为已停车 Blue 的需求');
  assert.equal(model.roleQueue.slice(0, 4).every((c) => c === 'Blue'), true);
  assert.deepEqual(model.roleQueue.slice().sort(), queueBefore.slice().sort(), '队列多重集不变');
  assert.equal(refreshCalls, 1, 'ROLE_QUEUE_CHANGED 事件只同步一次角色线');
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"sort"}') >= 0);
  void gp;
});

// ===========================================================================
// 直升机（VIP）
// ===========================================================================
test('直升机：广告成功 → 选车状态 → 点车投放至 VIP 车位 7 并恢复；VIP 占用时提示', async () => {
  const { gp, board, model } = await setup([REFRESH_LEVEL]);
  logCap.lines.length = 0;
  tapButton(gp.node.getChildByPath('btn_xiaochu'));
  await waitFor(() => LayerManager.isOpen(UIID.VipPage), 2000);
  assert.equal(model.isPaused, true);

  tapButton(LayerManager.get(UIID.VipPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.VipPage), 2000);
  assert.equal(gp.isChoosingVip(), true);
  assert.equal(gp.getNode('chooseTip')!.active, true);
  assert.equal(model.isPaused, true);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"vip"}') >= 0);

  // 暂停状态但处于选车模式：允许点击车辆
  tapCarInChoose('c0', board);
  assert.equal(model.getCar('c0')!.state, 'parked');
  assert.equal(model.getCar('c0')!.parkingIndex, 7);
  assert.equal(model.parkings[7].state, 'inuse');
  assert.equal(model.parkings[7].carId, 'c0');
  assert.equal(model.isPaused, false, '投放完成恢复游戏');
  assert.equal(gp.isChoosingVip(), false);
  assert.equal(gp.getNode('chooseTip')!.active, false);
  assert.equal(board.getCarNode('c0')!.parent, find('Scene/Parkings')!.children[7]);
  assert.equal(board.getCarView('c0')!.isParkedVisual, true);

  // VIP 车位已被占用 → toast，不打开弹窗、不暂停
  tapButton(gp.node.getChildByPath('btn_xiaochu'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.VipPage), false);
  assert.equal(model.isPaused, false);
  assert.ok(toastTexts().indexOf('VIP车位占用') >= 0);
});

test('直升机选车状态在重开当前关时被清空（取消选车）', async () => {
  const { gp, model } = await setup([SINGLE_CAR_LEVEL]);
  gp.setPaused(true);
  gp.beginChooseVipTarget();
  assert.equal(gp.isChoosingVip(), true);
  assert.equal(gp.getNode('chooseTip')!.active, true);
  assert.equal(model.isPaused, true);

  const ok = await gp.restartLevel();
  assert.equal(ok, true);
  assert.equal(gp.isChoosingVip(), false);
  assert.equal(gp.getNode('chooseTip')!.active, false);
  assert.equal(model.isPaused, false);
  assert.equal(model.parkings[7].state, 'locked');
  assert.equal(model.getCar('c0')!.state, 'board');
});

// ===========================================================================
// 暂停输入护栏
// ===========================================================================
test('打开设置暂停时触摸车辆被护栏拦截；关闭设置恢复后可正常挪车', async () => {
  const { gp, board, model } = await setup([SINGLE_CAR_LEVEL]);

  tapButton(gp.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(model.isPaused, true);

  // 暂停中触摸：不消费射线、不改变模型
  touchStart();
  assert.equal(model.getCar('c0')!.state, 'board');
  assert.equal(model.parkings[0].state, 'empty');

  tapButton(LayerManager.get(UIID.SettingPage)!.node.getChildByPath('panel/btn_close'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(model.isPaused, false);

  tapCar('c0', board);
  assert.equal(model.getCar('c0')!.state, 'parked');
  assert.equal(model.parkings[0].state, 'inuse');
  assert.equal(board.getCarNode('c0')!.parent, find('Scene/Parkings')!.children[0]);
});

// ===========================================================================
// 车位解锁（分享 / 广告）
// ===========================================================================
test('车位解锁：4 号分享成功变空位；5 号广告失败保持锁定；6 号广告成功解锁且重复点击不再触发广告', async () => {
  const { model } = await setup([SINGLE_CAR_LEVEL]);
  const parkingsRoot = find('Scene/Parkings')!;
  const slot4 = parkingsRoot.children[4];
  const slot5 = parkingsRoot.children[5];
  const slot6 = parkingsRoot.children[6];
  const lock4 = slot4.getChildByPath('sprite/park-002')!;
  const lock5 = slot5.getChildByPath('sprite/park-003')!;
  const lock6 = slot6.getChildByPath('sprite/park-003')!;

  // 初始 4..6 均锁定
  for (const [i, slot] of ([[4, slot4], [5, slot5], [6, slot6]] as Array<[number, Node]>)) {
    assert.equal(model.parkings[i].state, 'locked');
    assert.equal(slot.name, 'lock');
    assert.equal(slot.getChildByPath('sprite/park-001')!.active, false);
  }

  // 4 号：分享解锁
  logCap.lines.length = 0;
  tapParking(4);
  assert.equal(model.parkings[4].state, 'empty');
  assert.equal(slot4.name, 'empty');
  assert.equal(slot4.getChildByPath('sprite/park-001')!.active, true);
  assert.equal(lock4.active, false);
  assert.ok(logCap.lines.some((l) => l.indexOf('[PlatformManager:Mock] shareGame') === 0));
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] share_request {}') >= 0, '分享应上报 share_request');
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] share_success {}') >= 0, '分享成功应上报 share_success');
  assert.ok(
    logCap.lines.indexOf('[Analytics:Mock] parking_unlock {"slot":4,"method":"share"}') >= 0,
    '分享解锁应上报 parking_unlock'
  );

  // 5 号：广告失败保持锁定并提示
  PlatformManager.instance.setMockResult(false);
  logCap.lines.length = 0;
  tapParking(5);
  await flushPromises();
  assert.equal(model.parkings[5].state, 'locked');
  assert.equal(slot5.name, 'lock');
  assert.equal(lock5.active, true);
  assert.equal(slot5.getChildByPath('sprite/park-001')!.active, false);
  assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"unlock5"}') >= 0);

  // 6 号：广告成功解锁
  PlatformManager.instance.setMockResult(true);
  logCap.lines.length = 0;
  tapParking(6);
  assert.equal(model.parkings[6].state, 'empty');
  assert.equal(slot6.name, 'empty');
  assert.equal(slot6.getChildByPath('sprite/park-001')!.active, true);
  assert.equal(lock6.active, false);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"unlock6"}') >= 0);
  assert.ok(logCap.lines.some((l) => l.indexOf('[PlatformManager:Mock] showVideoAd') === 0));
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_request {"scene":"unlock6"}') >= 0);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_close_complete {"scene":"unlock6"}') >= 0);
  assert.ok(
    logCap.lines.indexOf('[Analytics:Mock] parking_unlock {"slot":6,"method":"ad"}') >= 0,
    '广告解锁应上报 parking_unlock'
  );

  // 已解锁车位再次点击不再弹广告/记埋点
  logCap.lines.length = 0;
  tapParking(6);
  await flushPromises();
  assert.equal(model.parkings[6].state, 'empty');
  assert.equal(logCap.lines.some((l) => l.indexOf('[Analytics:Mock] ad_click') >= 0), false);

  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

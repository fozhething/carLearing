// GamePlay：GamePage + BoardView 整局联动（真实触摸射线 → 停车 → 乘客到达 → 上车 → 满车离场 → 通关/失败；过期回调安全）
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

const FAIL_LEVEL = {
  levelId: 1,
  cars: [
    { type: 'Sedan', color: 'Blue', x: 5, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Blue', x: -5, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Blue', x: 5, z: -5, rotY: 180 },
    { type: 'Sedan', color: 'Blue', x: -5, z: -5, rotY: 180 },
    { type: 'Sedan', color: 'Red', x: 0, z: -8, rotY: 180 },
  ],
  garages: [],
};

const FIVE_BLUE_LEVEL = {
  levelId: 1,
  cars: [
    { type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Blue', x: -5, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Blue', x: 5, z: 0, rotY: 0 },
    { type: 'Sedan', color: 'Blue', x: 0, z: -5, rotY: 180 },
    { type: 'Sedan', color: 'Blue', x: -5, z: -5, rotY: 180 },
  ],
  garages: [],
};

async function setup(levels: any[], levelToOpen = 1) {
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
  const gp = (await LayerManager.open(UIID.GamePage, { level: levelToOpen })) as GamePage;
  return { src, gp, board: gp.getBoard()!, model: gp.getModel() };
}

/** 走真实触摸链路点击一辆车：相机射线垂直向下瞄准车辆世界坐标（纯数学点选） */
function tapCar(carId: string, board: any): void {
  const mock = getMock();
  const carNode = board.getCarNode(carId);
  assert.ok(carNode, `找不到车节点 ${carId}`);
  const wp = carNode.getWorldPosition();
  mock.cameraRay = { origin: { x: wp.x, y: 5, z: wp.z }, direction: { x: 0, y: -1, z: 0 }, enabled: true };
  input.emit(Input.EventType.TOUCH_START, new (EventTouch as any)(10, 10));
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

test('单蓝车完整通关：真实点击 → 挪车到车位 → 乘客逐一走到上车点并上车 → 满车离场 → SuccessPage 且存档推进', async () => {
  const { src, gp, board, model } = await setup([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  assert.equal(model.cars.length, 1);

  // 1. 点车（输入链路：input → Camera → PhysicsSystem 队列 → BoardView 回调 → GamePage）
  tapCar('c0', board);
  assert.equal(model.getCar('c0')!.state, 'parked');
  assert.equal(model.parkings[0].state, 'inuse');
  assert.equal(board.getCarNode('c0')!.parent, find('Scene/Parkings')!.children[0]);
  assert.equal(board.getCarView('c0')!.isParkedVisual, true);

  // 2. 驱动乘客到达与上客，直到通关
  let ticks = 0;
  while (model.status === 'playing' && ticks++ < 80) {
    gp.update(2);
  }
  assert.equal(model.status, 'win');
  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
  assert.equal(UserData.data.level, 2);
  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
  assert.ok(LayerManager.isOpen(UIID.SuccessPage));
  assert.equal(model.cars[0].state, 'gone');
  assert.equal(model.roleQueue.length, 0);
  assert.equal(find('Scene/Roles')!.children.length, 0, '乘客全部上车后队列清空');
  // 音效：移车 0.8 一次、上客 0.45 四次
  assert.equal(src.oneShotCalls.filter((c: any) => c.volume === 0.8).length, 1);
  assert.equal(src.oneShotCalls.filter((c: any) => c.volume === 0.45).length, 4);
  void levelText;
});

test('失败流程：4 蓝车占满 4 个免费车位后，红乘客到达无同色车且无空位 → LEVEL_FAIL → RevivePage；广告复活后继续游戏', async () => {
  const { src, gp, board, model } = await setup([FAIL_LEVEL, makeSmallLevel(2)]);
  void src;
  // 队首为 Red，先驱动队首从第一个门走到上车点（此时有空位 → wait，保持就绪）
  gp.update(5);
  assert.equal(board.isRoleFrontReady(), true);
  assert.equal(model.status, 'playing');

  // 依次把 4 辆蓝车停入 0..3 号位
  for (let i = 0; i < 4; i++) {
    tapCar(`c${i}`, board);
    assert.equal(model.getCar(`c${i}`)!.state, 'parked');
    if (i < 3) assert.equal(model.status, 'playing');
  }
  assert.equal(model.status, 'fail');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), true);

  // 复活：广告成功 → 模型回 playing、重排队列、关闭 RevivePage，并立即尝试上客
  const revive = LayerManager.get(UIID.RevivePage)!;
  tapButton(revive.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(model.status, 'playing');
  assert.equal(model.isPaused, false);
  // 复活排序后队列前 16 个为 Blue → 已停车的蓝车立刻上了 1 名乘客
  const boardedTotal = model.cars.filter((c) => c.garageId === null).reduce((n, c) => n + c.roleNum, 0);
  assert.ok(boardedTotal >= 1, '复活后应立即重试上客（蓝乘客上已停蓝车）');
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);

  // 继续驱动：蓝乘客继续上车
  gp.update(2);
  const boardedLater = model.cars.filter((c) => c.garageId === null).reduce((n, c) => n + c.roleNum, 0);
  assert.ok(boardedLater > boardedTotal || model.status !== 'playing');
});

test('点击被挡车：返回 blocked 仅抖动、模型状态不变，不播放移车音效', async () => {
  const { src, board, model } = await setup([
    {
      levelId: 1,
      cars: [
        { type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 },
        { type: 'Sedan', color: 'Red', x: 0, z: 3, rotY: 0 },
      ],
      garages: [],
    },
  ]);
  tapCar('c0', board);
  assert.equal(model.getCar('c0')!.state, 'board');
  assert.equal(model.parkings[0].state, 'empty');
  assert.equal(src.oneShotCalls.length, 0, '被挡不播放移车音效');
  assert.equal(warns.length, 0);
  assert.equal(board.getCarNode('c0')!.getPosition().z, 0, '抖动后回到原位');
});

test('无空车位：点击可移动的车 → toast「没有车位了」，车辆仍留在场上', async () => {
  const { gp, board, model } = await setup([FIVE_BLUE_LEVEL]);
  for (let i = 0; i < 4; i++) {
    tapCar(`c${i}`, board);
    assert.equal(model.getCar(`c${i}`)!.state, 'parked');
  }
  assert.equal(model.parkings[3].state, 'inuse');
  tapCar('c4', board);
  assert.equal(model.getCar('c4')!.state, 'board');
  const toastSys = find('UI/ToastSysterm')!;
  const texts = toastSys.children
    .filter((c: any) => c.active)
    .map((c: any) => c.getChildByPath('bg/Label').getComponent(Label).string);
  assert.ok(texts.indexOf('没有车位了') >= 0, `toast: ${texts.join(',')}`);
  assert.equal(warns.length, 0);
  void gp;
});

test('过期动画回调不破坏新关卡：旧移车 tween 在切关/重开后完成，不污染模型与棋盘', async () => {
  const { gp, board, model } = await setup([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  getMock().tweenManual = true;
  try {
    tapCar('c0', board);
    assert.equal(model.getCar('c0')!.state, 'moving');
    assert.equal(board.isAnimating(), true);

    // 重开当前关：销毁旧节点、重建棋盘与模型
    const ok = await gp.restartLevel();
    assert.equal(ok, true);
    assert.equal(model.getCar('c0')!.state, 'board');
    assert.equal(model.parkings[0].state, 'empty');
    assert.equal(model.status, 'playing');

    // 旧 tween 队列此刻才执行回调
    assert.doesNotThrow(() => getMock().flushTweens());
    assert.equal(model.getCar('c0')!.state, 'board', '过期 finishCarMove 不应改变新关卡状态');
    assert.equal(model.parkings[0].state, 'empty');
    assert.equal(model.status, 'playing');
    const node = board.getCarNode('c0')!;
    assert.ok(node && node.isValid);
    assert.equal(node.parent, find('Scene/Levels'));
    assert.equal(warns.length, 0, `不应抛错: ${warns.map((w) => w.join(' ')).join(' | ')}`);
  } finally {
    getMock().tweenManual = false;
  }
});

test('胜利弹窗「下一关」→ 进入第 2 关并重建棋盘（旧车节点清空、新关卡车节点生成）', async () => {
  const { gp, board, model } = await setup([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  tapCar('c0', board);
  let ticks = 0;
  while (model.status === 'playing' && ticks++ < 80) gp.update(2);
  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);

  const success = LayerManager.get(UIID.SuccessPage)!;
  tapButton(success.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.SuccessPage), 2000);
  const levels = find('Scene/Levels')!;
  await waitFor(() => gp.getLevelId() === 2 && levels.children.length === makeSmallLevel(2).cars.length, 2000);
  assert.equal(levelText(gp), '第2关');
  assert.equal(model.levelId, 2);
  assert.equal(model.cars.length, makeSmallLevel(2).cars.length);
  assert.equal(levels.children.length, makeSmallLevel(2).cars.length);
  assert.ok(board.getCarNode('c0'));
  await flushPromises();
  assert.equal(warns.length, 0);
});

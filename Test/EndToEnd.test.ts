// EndToEnd：从首页开始 → 失败 → 复活 → 通关 → 下一关；失败 → 复活关闭 → 失败页重玩/返回首页 → 再开一局
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, EventTouch, find, Input, input, Label, Node, Vec3 } from 'cc';
import { RoleView } from '../assets/scripts/game/RoleView';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { StorageManager } from '../assets/scripts/core/StorageManager';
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

async function setup(levels: any[]) {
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
  return { src };
}

/** 从首页点击「开始游戏」进入 GamePage */
async function startFromHome(): Promise<{ home: any; gp: GamePage; board: any; model: any }> {
  const home = await LayerManager.open(UIID.HomePage);
  assert.ok(home, '首页应成功打开');
  tapButton(home!.node.getChildByPath('Button'));
  await waitFor(
    () => !!GamePage.current && LayerManager.isOpen(UIID.GamePage) && !LayerManager.isOpen(UIID.HomePage),
    3000
  );
  const gp = GamePage.current as GamePage;
  const board = gp.getBoard()!;
  await waitFor(() => !!board.getCarNode('c0'), 3000);
  return { home, gp, board, model: gp.getModel() };
}

function tapCar(carId: string, board: any): void {
  const carNode = board.getCarNode(carId);
  assert.ok(carNode, `找不到车节点 ${carId}`);
  const wp = carNode.getWorldPosition();
  const mock = getMock();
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

// ===========================================================================
test('全链路：首页 → 第 1 关 → 占满车位失败 → 广告复活 → 打完通关 → 下一关第 2 关', async () => {
  await setup([FAIL_LEVEL, makeSmallLevel(2)]);
  const { gp, board, model } = await startFromHome();
  assert.equal(gp.getLevelId(), 1);
  assert.equal(levelText(gp), '第1关');
  assert.equal(model.status, 'playing');
  assert.ok(logCap.lines.some((l) => l === '[Analytics:Mock] level_start {"level":1}'));

  // 队首 Red 从第一个门走到上车点并保持等待
  gp.update(5);
  assert.equal(board.isRoleFrontReady(), true);
  assert.equal(model.status, 'playing');

  // 4 辆蓝车占满 4 个免费车位 → 红乘客无同色车且无空位 → 失败
  for (let i = 0; i < 4; i++) {
    tapCar(`c${i}`, board);
    assert.equal(model.getCar(`c${i}`)!.state, 'parked');
  }
  assert.equal(model.status, 'fail');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(UserData.data.level, 1, '失败不推进进度');

  // 广告复活：恢复 playing、重排队列、关闭 RevivePage
  logCap.lines.length = 0;
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(model.status, 'playing');
  assert.equal(model.isPaused, false);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"revive"}') >= 0);

  // 继续驱动：蓝车先上满离场，空位出现后把红车停入，最终全部完成 → 通关
  let guard = 0;
  while (model.status === 'playing' && guard++ < 600) {
    const red = model.getCar('c4');
    if (red && red.state === 'board' && model.parkings.some((p) => p.state === 'empty')) {
      tapCar('c4', board);
    }
    gp.update(2);
  }
  assert.equal(model.status, 'win', `应在预算内通关（guard=${guard}）`);
  assert.equal(model.roleQueue.length, 0);
  for (const c of model.cars) assert.equal(c.state, 'gone');

  await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 3000);
  assert.equal(UserData.data.level, 2, '通关推进进度到第 2 关');
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);
  assert.ok(
    logCap.lines.some((l) => l.indexOf('[Analytics:Mock] level_finish') === 0 && l.indexOf('"result":"win"') >= 0)
  );

  // SuccessPage「下一关」→ 进入第 2 关并重建棋盘
  tapButton(LayerManager.get(UIID.SuccessPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(
    () => !LayerManager.isOpen(UIID.SuccessPage) && gp.getLevelId() === 2 && model.levelId === 2,
    3000
  );
  assert.equal(levelText(gp), '第2关');
  assert.equal(model.status, 'playing');
  assert.equal(model.isPaused, false);
  assert.equal(model.cars.length, makeSmallLevel(2).cars.length);
  await waitFor(() => find('Scene/Levels')!.children.length === makeSmallLevel(2).cars.length, 3000);
  assert.ok(board.getCarNode('c0'));
  assert.equal(UserData.data.level, 2, '下一关不再额外推进进度');
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] level_start {"level":2}') >= 0);
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

test('失败 → 关复活页 → 失败页重玩后：车辆复用仍保留座位锚点，乘客正常挂在座位上显示', async () => {
  await setup([FAIL_LEVEL, makeSmallLevel(2)]);
  const { gp, board, model } = await startFromHome();
  gp.update(5);
  assert.equal(board.isRoleFrontReady(), true);
  for (let i = 0; i < 4; i++) tapCar(`c${i}`, board);
  assert.equal(model.status, 'fail');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);

  // 关叉 → 失败页 → 重玩（复用对象池里的车辆节点）
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(
    () => !LayerManager.isOpen(UIID.FailPage) && model.status === 'playing' && !!board.getCarNode('c4'),
    3000
  );
  assert.equal(model.levelId, 1);
  assert.equal(gp.getLevelId(), 1);

  // 新局停放红车 c4，驱动乘客队列直到有红乘客上车
  tapCar('c4', board);
  assert.equal(model.getCar('c4')!.state, 'parked');
  let guard = 0;
  while (model.getCar('c4')!.roleNum === 0 && guard++ < 120) gp.update(0.5);
  assert.ok(model.getCar('c4')!.roleNum >= 1, '模型逻辑上乘客应已上车');

  const carNode = board.getCarNode('c4')!;
  const seats = carNode.getChildByName('Seets')!;
  assert.equal(seats.children.length, 4, '复用车辆后座位锚点应保持 4 个');
  assert.equal(seats.children[0].name, 'Cube');
  const bag = seats.children[0].children;
  assert.ok(bag.length >= 1, '座位上应出现乘客小人节点');
  const passenger = bag[bag.length - 1];
  assert.equal(passenger.isValid, true);
  assert.equal(passenger.active, true);
  assert.equal(passenger.parent, seats.children[0]);
  const rv = passenger.getComponent(RoleView);
  assert.ok(rv);
  assert.equal(rv!.status, 'sit');
  assert.equal(rv!.color, 'Red');
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

test('失败闭环：首页 → 失败 → 复活页关闭 → 失败页重玩 → 再次失败 → 返回首页 → 再从首页开局', async () => {
  await setup([makeSmallLevel(1), makeSmallLevel(2)]);
  const { gp, board, model } = await startFromHome();
  const oldGp = gp;

  // 失败 → 复活页 → 关闭 → 失败页
  assert.equal(model.settleFail('manual'), true);
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);

  // 失败页「重玩」：当前关重置、不换页面实例
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(
    () => !LayerManager.isOpen(UIID.FailPage) && model.status === 'playing' && model.getCar('c0')!.state === 'board',
    3000
  );
  await waitFor(() => !!board.getCarNode('c0'), 3000);
  assert.equal(GamePage.current, oldGp);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
  assert.equal(model.levelId, 1);
  assert.equal(model.isPaused, false);
  assert.equal(model.roleQueue.length, 24);
  assert.equal(levelText(gp), '第1关');
  assert.equal(UserData.data.level, 1, '重玩不推进进度');

  // 再次失败 → 关闭复活页 → 失败页「返回」→ 首页
  assert.equal(model.settleFail('again'), true);
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg1'));
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), false);
  assert.equal(GamePage.current, null);
  assert.equal(find('Scene/Levels')!.children.length, 0, '返回首页应清理棋盘');

  // 首页仍可再次开始：生成新的 GamePage 实例并进入第 1 关
  const home = LayerManager.get(UIID.HomePage)!;
  assert.ok(home);
  tapButton(home.node.getChildByPath('Button'));
  await waitFor(
    () =>
      !!GamePage.current &&
      GamePage.current !== oldGp &&
      LayerManager.isOpen(UIID.GamePage) &&
      !LayerManager.isOpen(UIID.HomePage),
    3000
  );
  const newGp = GamePage.current as GamePage;
  const newBoard = newGp.getBoard()!;
  await waitFor(() => !!newBoard.getCarNode('c0'), 3000);
  assert.equal(newGp.getLevelId(), 1);
  assert.equal(levelText(newGp), '第1关');
  assert.equal(newGp.getModel().status, 'playing');
  assert.equal(find('Scene/Levels')!.children.length, makeSmallLevel(1).cars.length);
  await flushPromises();
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

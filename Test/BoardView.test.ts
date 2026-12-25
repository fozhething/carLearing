// BoardView：3D 关卡装配、真实触摸射线路径、表现方法、清理
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Camera, EventTouch, find, Input, input, MeshRenderer, Node, Vec3 } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { UserData } from '../assets/scripts/core/UserData';
import { BoardCallbacks, BoardView } from '../assets/scripts/game/BoardView';
import { GameModel } from '../assets/scripts/game/GameModel';
import { Label3D } from '../assets/scripts/game/Label3D';
import { RoleView } from '../assets/scripts/game/RoleView';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import {
  getMock,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  makeTouchEvent,
  resetMock,
} from './helpers';

const origWarn = console.warn;
let warns: any[] = [];

interface Spy {
  car: string[];
  parking: number[];
  roleReady: number;
}

async function setupBoard(options: { garages?: boolean; cfg?: any } = {}) {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  RoleView.resetForTest();
  installDefaultBundleLoader();
  const cfg = options.cfg || makeSmallLevel(1, { garages: !!options.garages });
  makeScene();
  const scene = find('Scene') as Node;
  const board = scene.addComponent(BoardView) as BoardView;
  const model = new GameModel();
  model.initLevel(cfg);
  const spy: Spy = { car: [], parking: [], roleReady: 0 };
  const callbacks: BoardCallbacks = {
    onCarTap: (id) => spy.car.push(id),
    onParkingTap: (i) => spy.parking.push(i),
    onRoleReady: () => {
      spy.roleReady++;
    },
    onDispenseDone: () => {},
    onMoveDone: () => {},
    onExitDone: () => {},
    onHelicopterDone: () => {},
  };
  board.bind({
    levelsRoot: scene.getChildByName('Levels'),
    rolesRoot: scene.getChildByName('Roles'),
    parkingsRoot: scene.getChildByName('Parkings'),
    camera: find('Main Camera')!.getComponent(Camera),
    helicopterRoot: scene.getChildByPath('helicopterPoint/helicopter'),
    callbacks,
    interactionGuard: () => false,
  });
  await board.buildLevel(cfg, model, callbacks);
  return { board, model, spy, scene, cfg };
}

function approx(a: number, b: number, eps = 1e-5) {
  assert.ok(Math.abs(a - b) <= eps, `期望 ${b}，实际 ${a}`);
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
});

afterEach(() => {
  console.warn = origWarn;
});

// ===========================================================================
// 关卡装配
// ===========================================================================
test('buildLevel：按配置生成自由车节点（位置/朝向/CarView）与乘客队列（上限 31）', async () => {
  const cfg = makeSmallLevel(1);
  const { board, scene } = await setupBoard({ cfg });
  const levels = scene.getChildByName('Levels')!;
  assert.equal(levels.children.length, cfg.cars.length);
  for (let i = 0; i < cfg.cars.length; i++) {
    const id = `c${i}`;
    const node = board.getCarNode(id)!;
    assert.ok(node, `应有车节点 ${id}`);
    assert.equal(node.parent, levels);
    assert.equal(node.getPosition().x, cfg.cars[i].x);
    assert.equal(node.getPosition().z, cfg.cars[i].z);
    assert.equal(node.eulerAngles.y, cfg.cars[i].rotY);
    assert.equal(board.getCarView(id)!.carId, id);
  }
  // 队列长度 4+4+10+6=24，未超过 31
  const roles = scene.getChildByName('Roles')!;
  assert.equal(board.getRoleLine()!.count, 24);
  assert.equal(roles.children.length, 24);
});

test('buildLevel：车库生成 carbox 节点、GarageView、车库内车节点与 Label3D 数量', async () => {
  const cfg = makeSmallLevel(1, { garages: true });
  const { board, scene } = await setupBoard({ cfg });
  const levels = scene.getChildByName('Levels')!;
  assert.equal(levels.children.length, cfg.cars.length + 1);
  const gv = board.getGarageView('g0')!;
  assert.ok(gv);
  const garageNode = gv.node;
  assert.equal(garageNode.parent, levels);
  assert.equal(garageNode.getPosition().x, cfg.garages[0].x);
  assert.equal(garageNode.getPosition().z, cfg.garages[0].z);
  assert.equal(garageNode.eulerAngles.y, cfg.garages[0].rotY);
  assert.equal(garageNode.getChildByName('cars')!.children.length, 2);
  // 车库内车注册到 carViews（id = g0_0 / g0_1）
  assert.ok(board.getCarNode('g0_0'));
  assert.ok(board.getCarNode('g0_1'));
  assert.equal(board.getCarNode('g0_0')!.active, false, '车库内车默认不渲染');
  assert.equal(board.getCarNode('g0_1')!.active, false, '车库内车默认不渲染');
  assert.equal(board.getCarView('g0_0')!.color, 'Purple');
  const label = garageNode.getChildByPath('tips/num')!.getComponent(Label3D)!;
  assert.equal(label.string, '2');
  // 队列 24 + 4 + 6 = 34 → 可见 31
  assert.equal(board.getRoleLine()!.count, 31);
  assert.equal(scene.getChildByName('Roles')!.children.length, 31);
  // 出车时恢复激活（playGarageDispense 内部/playDispense 都会置 active=true）
  board.playGarageDispense('g0', 'g0_0', 1);
  assert.equal(board.getCarNode('g0_0')!.active, true, '出车后车辆应恢复渲染激活');
});

// ===========================================================================
// 触摸点选（纯数学地面交点 + OBB）
// ===========================================================================
/** 让相机射线垂直向下穿过世界坐标 (x,z) */
function aimGroundWorld(x: number, z: number): void {
  getMock().cameraRay = { origin: { x, y: 5, z }, direction: { x: 0, y: -1, z: 0 }, enabled: true };
}

function aimSlot(board: BoardView, index: number): void {
  const anchor = board.getParkingsView().getAnchorWorldPos(index);
  aimGroundWorld(anchor.x, anchor.z);
}

function aimCar(board: BoardView, carId: string): void {
  const node = board.getCarNode(carId);
  assert.ok(node, `找不到车节点 ${carId}`);
  const wp = node.getWorldPosition();
  aimGroundWorld(wp.x, wp.z);
}

test('TOUCH_START → 车位点选：瞄准 4/5 号锁定车位中心 → onParkingTap，且不再触发车辆', async () => {
  const { board, spy } = await setupBoard();
  aimSlot(board, 4);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(100, 100));
  assert.deepEqual(spy.parking, [4]);
  assert.deepEqual(spy.car, []);

  aimSlot(board, 5);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(100, 100));
  assert.deepEqual(spy.parking, [4, 5]);
  assert.deepEqual(spy.car, []);
});

test('车位点选：7 号 VIP 位与 0..3 空位不触发 onParkingTap，命中车位后不再判车', async () => {
  const { board, spy } = await setupBoard();
  // VIP 7 号位
  aimSlot(board, 7);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.parking, []);
  assert.deepEqual(spy.car, []);

  // 0 号空位
  aimSlot(board, 0);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.parking, []);
  assert.deepEqual(spy.car, []);
});

test('TOUCH_START → 车辆点选：瞄准车 c1 世界坐标 → onCarTap(c1)，不触发车位', async () => {
  const { board, spy } = await setupBoard();
  aimCar(board, 'c1');
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(200, 300));
  assert.deepEqual(spy.car, ['c1']);
  assert.deepEqual(spy.parking, []);
});

test('车辆点选：点击点同时在多辆 board 车 OBB 内时取最近的一辆', async () => {
  const cfg = {
    levelId: 1,
    cars: [
      { type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 },
      { type: 'Sedan', color: 'Red', x: 0, z: 1.6, rotY: 0 },
    ],
    garages: [],
  };
  const { board, spy } = await setupBoard({ cfg });
  // Levels 世界 (0,0.1,15)；局部 (0,0.8) 同时落在两车（含 0.2 容差）范围内：
  // 距 c0 中心 0.8，距 c1 中心 0.8 → 取 z=0.7 使 c0 更近
  aimGroundWorld(0, 15 + 0.7);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.car, ['c0']);
});

test('interactionGuard 拦截、空白点击无回调、射线与地面平行时安全返回', async () => {
  const { board, spy } = await setupBoard();

  board.setInteractionGuard(() => true);
  aimCar(board, 'c0');
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.car, []);
  assert.deepEqual(spy.parking, []);

  board.setInteractionGuard(() => false);
  // 空白位置
  aimGroundWorld(100, 100);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.car, []);
  assert.deepEqual(spy.parking, []);

  // 射线水平（与地面平行）
  getMock().cameraRay = { origin: { x: 0, y: 5, z: 15 }, direction: { x: 0, y: 0, z: 1 }, enabled: true };
  assert.doesNotThrow(() => board.handleTouch(10, 10));
  assert.deepEqual(spy.car, []);
});

test('选直升机模式：跳过车位判断，直接命中车辆 c2', async () => {
  const { board, spy } = await setupBoard();
  board.setChoosingVip(true);
  // 瞄准 4 号车位中心：选车模式下不触发 onParkingTap
  aimSlot(board, 4);
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.parking, []);
  assert.deepEqual(spy.car, []);

  aimCar(board, 'c2');
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.car, ['c2']);
});

test('演员到达上车点：BoardView.tick 驱动 RoleLine（从第一个门走 L 形路径），回调 onRoleReady', async () => {
  const { board, spy, scene } = await setupBoard();
  assert.equal(spy.roleReady, 0);
  const front = scene.getChildByName('Roles')!.children[0];
  assert.equal(front.getPosition().x, -10, '角色应从第一个门内 (x=-10) 出现');
  board.tick(2);
  assert.equal(spy.roleReady, 0, '2s 尚不足以走完门列 + 前排（默认速度 8，还差 0.2）');
  approx(front.getPosition().z, 0.2, 1e-5); // 先沿门列走到 z=0.2
  approx(front.getPosition().x, -0.2, 1e-5); // 剩余 9.8 已沿 +x 走到 x=-0.2
  assert.equal(front.eulerAngles.y, 90, '进入前排后转向 +x');
  board.tick(3);
  assert.equal(spy.roleReady, 1);
  assert.equal(board.isRoleFrontReady(), true);
  const p = front.getPosition();
  approx(p.x, 0);
  approx(p.z, 0.2);
  board.tick(1);
  assert.equal(spy.roleReady, 1, '同一到达只通知一次');
});

// ===========================================================================
// 表现方法
// ===========================================================================
test('playMoveToParking：车移动并挂载到车位锚点、切换停车视觉、清空动画锁并回调', async () => {
  const { board, model, scene } = await setupBoard();
  assert.equal(model.handleCarTap('c0').kind, 'move');
  let done = 0;
  board.playMoveToParking('c0', 0, () => done++);
  assert.equal(done, 1);
  assert.equal(board.isAnimating(), false);
  const node = board.getCarNode('c0')!;
  const slot0 = scene.getChildByName('Parkings')!.children[0];
  assert.equal(node.parent, slot0, '停车后应挂到对应车位 slot');
  const anchor = board.getParkingsView().getAnchorWorldPos(0);
  const wp = node.getWorldPosition();
  approx(wp.x, anchor.x);
  approx(wp.z, anchor.z);
  approx(wp.y, 0.1, 1e-5); // 落在地面，不再被抬到车位贴图平面 y=0.5
  approx(node.eulerAngles.y, -30, 1e-4); // 与车位贴图长轴对齐、车头朝向道路
  const view = board.getCarView('c0')!;
  assert.equal(view.isParkedVisual, true);
  assert.equal(node.getChildByName('arrow')!.active, false);
  approx(node.scale.x, 1.15);

  // 不存在的车：安全回调
  let missing = 0;
  board.playMoveToParking('nope', 0, () => missing++);
  assert.equal(missing, 1);
});

test('playMoveToParking（新路线）：方向接近目标时近乎直线，先到车位正前方马路入口再驶入车位', async () => {
  const cfg = {
    levelId: 1,
    cars: [{ type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 180 }],
    garages: [],
  };
  const { board, model, scene } = await setupBoard({ cfg });
  assert.equal(model.handleCarTap('c0').kind, 'move');
  const mock = getMock();
  mock.tweenManual = true;
  let done = 0;
  board.playMoveToParking('c0', 0, () => done++);
  const tw = mock.tweenQueue[0];
  const tos = tw._actions.filter((a: any) => a.type === 'to');
  const moves = tos.filter((a: any) => a.props && a.props.worldPosition);
  const aligns = tos.filter((a: any) => a.props && !a.props.worldPosition && a.props.eulerAngles);
  // Levels 局部：车 (0,0) 朝 -z，0 号车位 local (5,-15.653)，入口 (5,-11.4) → 世界 z=15-11.4=3.6
  assert.equal(moves.length, 2, '直接路线应只有两段位移：到马路入口 + 驶入车位');
  assert.equal(aligns.length, 1, '停稳后原地回正到 -30°');
  approx(moves[0].props.worldPosition.x, 5);
  approx(moves[0].props.worldPosition.z, -11.4 + 15);
  approx(moves[1].props.worldPosition.x, 5);
  approx(moves[1].props.worldPosition.z, -0.653, 1e-4);
  // 位移段车头朝向 = 实际位移方向（第一段从车到入口；第二段入口→车位朝 -z = 180°）
  const carStart = board.getCarNode('c0')!.getWorldPosition();
  const h1 = (Math.atan2(moves[0].props.worldPosition.x - carStart.x, moves[0].props.worldPosition.z - carStart.z) * 180) / Math.PI;
  approx(moves[0].props.eulerAngles.y, h1, 0.001);
  approx(moves[1].props.eulerAngles.y, 180, 0.001);
  const alignDiff = Math.abs((((aligns[0].props.eulerAngles.y - -30) % 360) + 540) % 360 - 180);
  assert.ok(alignDiff < 0.001, `原地回正目标应与 -30 等价，实际 ${aligns[0].props.eulerAngles.y}`);
  mock.flushTweens();
  assert.equal(done, 1);
  const node = board.getCarNode('c0')!;
  assert.equal(node.parent, scene.getChildByName('Parkings')!.children[0]);
  approx(node.getWorldPosition().x, 5);
  approx(node.getWorldPosition().z, -0.653, 1e-4);
  approx(node.eulerAngles.y, -30, 1e-4);
});

test('playBlocked 安全执行；playGarageDispense 更新数量并把车放到出车终点；playHelicopter 落到 VIP 车位', async () => {
  const cfg = makeSmallLevel(1, { garages: true });
  const { board, model, scene } = await setupBoard({ cfg });

  assert.doesNotThrow(() => board.playBlocked('c0', 0.2));
  assert.doesNotThrow(() => board.playBlocked('nope', 0.2));

  // 车库出车
  model.tick(1 / 60);
  assert.equal(model.getCar('g0_0')!.state, 'dispensing');
  let dispensed = 0;
  board.playGarageDispense('g0', 'g0_0', 1, () => dispensed++);
  assert.equal(dispensed, 1);
  const gv = board.getGarageView('g0')!;
  assert.equal(gv.getNumberText(), '1');
  const gCar = board.getCarNode('g0_0')!;
  const levels = scene.getChildByName('Levels')!;
  assert.equal(gCar.parent, levels, '出车后车节点应脱离车库挂到 Levels');
  const gp = gv.node.getWorldPosition();
  // gDir=(0,-1) → 世界终点 (gp.x, 0.1, gp.z - 7)
  approx(gCar.getWorldPosition().x, gp.x);
  approx(gCar.getWorldPosition().z, gp.z - 7);
  approx(gCar.eulerAngles.y, 180);
  assert.equal(model.finishDispense('g0_0'), true);
  assert.equal(model.getCar('g0_0')!.state, 'board');

  // 直升机吊车到 VIP
  assert.equal(model.startHelicopter('c0'), true);
  let heliDone = 0;
  board.playHelicopter('c0', () => heliDone++);
  assert.equal(heliDone, 1);
  const c0 = board.getCarNode('c0')!;
  const slot7 = scene.getChildByName('Parkings')!.children[7];
  assert.equal(c0.parent, slot7);
  const anchor7 = board.getParkingsView().getAnchorWorldPos(7);
  approx(c0.getWorldPosition().x, anchor7.x);
  approx(c0.getWorldPosition().z, anchor7.z);
  approx(c0.getWorldPosition().y, 0.1, 1e-5);
  approx(c0.eulerAngles.y, -30, 1e-4);
  assert.equal(scene.getChildByPath('helicopterPoint/helicopter')!.active, false);
  assert.equal(board.isAnimating(), false);

  let noCar = 0;
  board.playHelicopter('nope', () => noCar++);
  assert.equal(noCar, 1);
});

test('applyCarColors / setSlotState / refreshRoles / clearLevel', async () => {
  const { board, model, scene } = await setupBoard();
  board.applyCarColors([{ carId: 'c0', color: 'Green' }]);
  assert.equal(board.getCarView('c0')!.color, 'Green');
  const meshs = board.getCarNode('c0')!.getChildByName('Meshs')!;
  assert.equal(meshs.getChildByName('Green')!.active, true);
  assert.equal(meshs.getChildByName('Blue')!.active, false);

  board.setSlotState(4, 'empty');
  const slot4 = scene.getChildByName('Parkings')!.children[4];
  assert.equal(slot4.name, 'empty');
  assert.equal(slot4.children[0].getChildByName('park-001')!.active, true);

  board.refreshRoles(model.roleQueue.slice(0, 3));
  assert.equal(scene.getChildByName('Roles')!.children.length, 3);
  assert.equal(board.getRoleLine()!.count, 3);

  board.clearLevel();
  assert.equal(scene.getChildByName('Levels')!.children.length, 0);
  assert.equal(scene.getChildByName('Roles')!.children.length, 0);
  assert.equal(board.getCarNode('c0'), null);
  assert.equal(board.getGarageView('g0'), null);
  assert.equal(board.getRoleLine(), null);
});

test('对象池与资源缓存：clearLevel 回收车辆/角色节点，重建同关复用节点且不重复加载资源', async () => {
  const { board, scene, cfg } = await setupBoard();
  const oldCar = board.getCarNode('c0')!;
  const oldRole = scene.getChildByName('Roles')!.children[0];
  const oldRoleNodes = scene.getChildByName('Roles')!.children.slice();
  const oldNodes = new Set<Node>([oldCar, oldRole, ...oldRoleNodes]);
  for (const id of ['c1', 'c2', 'c3']) oldNodes.add(board.getCarNode(id)!);
  const carBundlesLoads = getMock().bundles.get('CarColorsCars').loads.length;
  const charBundlesLoads = getMock().bundles.get('CarColorsCharacter').loads.length;
  assert.equal(carBundlesLoads, 4);
  assert.equal(charBundlesLoads, 9);

  board.clearLevel();
  assert.equal(scene.getChildByName('Levels')!.children.length, 0);
  assert.equal(scene.getChildByName('Roles')!.children.length, 0);
  const pool = scene.getChildByName('BoardPool')!;
  assert.ok(pool, '应创建对象池容器隐藏回收节点');
  assert.equal(pool.active, false);
  assert.ok(pool.children.length >= 4 + 24, '车辆与角色节点应回收到对象池');

  // 重建同关：完全复用池中节点，且不再请求资源
  const model2 = new GameModel();
  model2.initLevel(cfg);
  await board.buildLevel(cfg, model2);
  assert.equal(getMock().bundles.get('CarColorsCars').loads.length, carBundlesLoads, '不应重复加载车辆预制体');
  assert.equal(getMock().bundles.get('CarColorsCharacter').loads.length, charBundlesLoads, '不应重复加载角色资源/材质');
  assert.equal(scene.getChildByName('Levels')!.children.length, cfg.cars.length);
  assert.equal(scene.getChildByName('Roles')!.children.length, 24);
  assert.equal(scene.getChildByName('BoardPool')!.children.length, 0, '池中节点应全部复用');
  const newCars = ['c0', 'c1', 'c2', 'c3'].map((id) => board.getCarNode(id)!);
  for (const n of newCars) {
    assert.ok(n && n.isValid);
    assert.ok(oldNodes.has(n), '新关卡应复用上一关回收的节点');
  }
  assert.equal(board.getCarView('c0')!.color, cfg.cars[0].color);
  assert.equal(board.getCarView('c0')!.isParkedVisual, false);
  assert.equal(newCars[0].getChildByName('arrow')!.active, true);
  for (const seat of newCars[0].getChildByName('Seets')!.children) {
    const mr = seat.getComponent(MeshRenderer) as any;
    assert.equal(mr.enabled, false, '对象池复用车辆后座椅渲染器仍保持禁用');
    assert.equal(seat.active, true, '座椅锚点保持激活供乘客挂载');
  }
  const newRoles = scene.getChildByName('Roles')!.children.slice();
  for (const n of newRoles) assert.ok(oldNodes.has(n), '角色节点也应复用');
  const newRole = newRoles[0];
  assert.equal(newRole.getPosition().x, -10);
  assert.equal(newRole.getPosition().z, -6);
  assert.equal(newRole.active, true);
});

test('prewarmLevel：按当前池+场上节点计算缺口补建到对象池，随后 buildLevel 全量复用', async () => {
  const { board, scene } = await setupBoard(); // 场上：4 车（Sedan2/Bus1/Minivan1）+ 24 角色
  const targetCfg = {
    levelId: 2,
    cars: [
      { type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 },
      { type: 'Sedan', color: 'Green', x: -5, z: 0, rotY: 0 },
      { type: 'Sedan', color: 'Red', x: 5, z: 0, rotY: 0 },
      { type: 'Bus', color: 'Yellow', x: 0, z: -5, rotY: 180 },
      { type: 'Bus', color: 'White', x: -5, z: -5, rotY: 180 },
      { type: 'Minivan', color: 'Pink', x: 5, z: -5, rotY: 180 },
    ],
    garages: [],
  };
  // 目标需要 6 车（Sedan3/Bus2/Minivan1）与 min(31, 3*4+2*10+6=38)=31 角色；
  // 场上可回池：Sedan2/Bus1/Minivan1 + 角色24 → 缺口 Sedan1/Bus1 + 角色7 = 9 个任务
  const progress: Array<[number, number]> = [];
  const carLoads = getMock().bundles.get('CarColorsCars').loads.length;
  await board.prewarmLevel(targetCfg as any, (d, t) => progress.push([d, t]));
  assert.deepEqual(progress[progress.length - 1], [9, 9], '缺口任务应全部完成并回报进度');
  const pool = scene.getChildByName('BoardPool')!;
  assert.ok(pool);
  assert.equal(pool.children.length, 9, '对象池应补建 2 车 + 7 角色');
  assert.equal(getMock().bundles.get('CarColorsCars').loads.length, carLoads, '预热不重复加载资源');

  // 再次预热同一关：缺口为 0
  const progress2: Array<[number, number]> = [];
  await board.prewarmLevel(targetCfg as any, (d, t) => progress2.push([d, t]));
  assert.deepEqual(progress2, [[0, 0]]);
  assert.equal(pool.children.length, 9);

  // 切到目标关：旧场上节点回池 + 池中预热节点全部复用
  board.clearLevel();
  assert.equal(pool.children.length, 4 + 24 + 9);
  const model2 = new GameModel();
  model2.initLevel(targetCfg as any);
  await board.buildLevel(targetCfg as any, model2);
  assert.equal(scene.getChildByName('Levels')!.children.length, 6);
  assert.equal(scene.getChildByName('Roles')!.children.length, 31);
  assert.equal(pool.children.length, 0, '预热节点应全部被复用');
  assert.equal(board.getRoleLine()!.count, 31);
});

test('onDestroy 注销 input 监听，后续触摸不再回调', async () => {
  const { board, spy } = await setupBoard();
  aimCar(board, 'c0');
  board.onDestroy();
  input.emit(Input.EventType.TOUCH_START, makeTouchEvent(10, 10));
  assert.deepEqual(spy.car, []);
  void warns;
});

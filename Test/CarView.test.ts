// CarView：颜色网格切换、场上/停车视觉、抖动、路点移动、离场、乘客入座
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { find, instantiate, MeshRenderer, Node, SkeletalAnimation, Vec3 } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import {
  ALIGN_DURATION,
  CarView,
  EXIT_MAX_DURATION,
  EXIT_MIN_DURATION,
  EXIT_SPEED,
  MOVE_MAX_DURATION,
  MOVE_MIN_DURATION,
  MOVE_SPEED,
  durationFor,
} from '../assets/scripts/game/CarView';
import { CAR_SPECS } from '../assets/scripts/game/CarSpecs';
import { CarState } from '../assets/scripts/game/GameModel';
import { CarColor, CarType } from '../assets/scripts/game/GameTypes';
import { RoleView } from '../assets/scripts/game/RoleView';
import {
  flushPromises,
  getMock,
  installDefaultBundleLoader,
  makeScene,
  resetMock,
} from './helpers';

const origWarn = console.warn;

beforeEach(() => {
  resetMock();
  AssetsManager.resetForTest();
  RoleView.resetForTest();
  console.warn = () => {};
  installDefaultBundleLoader();
  makeScene();
});

afterEach(() => {
  console.warn = origWarn;
});

function state(id: string, type: CarType, color: CarColor): CarState {
  return {
    id,
    type,
    color,
    x: 0,
    z: 0,
    rotY: 0,
    state: 'board',
    garageId: null,
    parkingIndex: -1,
    roleNum: 0,
    capacity: CAR_SPECS[type].seats,
  };
}

async function makeCar(type: CarType, color: CarColor, id = 'c0'): Promise<{ node: Node; view: CarView }> {
  const prefab = await AssetsManager.loadPrefab('CarColorsCars', type);
  const node = instantiate(prefab) as Node;
  const view = node.addComponent(CarView);
  view.init(state(id, type, color));
  return { node, view };
}

function approx(a: number, b: number, eps = 1e-5) {
  assert.ok(Math.abs(a - b) <= eps, `期望 ${b}，实际 ${a}`);
}

test('init：按颜色名激活唯一网格（其余隐藏），所有 top 保持 active，arrow 显示、scale=1', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  const meshs = node.getChildByName('Meshs')!;
  for (const child of meshs.children) {
    assert.equal(child.active, child.name === 'Blue', `${child.name} active 应为 ${child.name === 'Blue'}`);
    assert.equal(child.children[0].name, 'top');
    assert.equal(child.children[0].active, true);
  }
  assert.equal(node.getChildByName('arrow')!.active, true);
  assert.equal(node.scale.x, 1);
  assert.equal(node.scale.y, 1);
  assert.equal(view.carId, 'c0');
  assert.equal(view.color, 'Blue');
  assert.equal(view.getCapacity(), 4);
  // 座椅锚点 Cube 的渲染器应被禁用，但节点本身仍激活（乘客要挂到锚点下）
  const seats = node.getChildByName('Seets')!;
  for (const seat of seats.children) {
    assert.equal(seat.active, true, `${seat.name} 应保持 active`);
    const mr = seat.getComponent(MeshRenderer) as any;
    assert.ok(mr, `${seat.name} 应有 MeshRenderer`);
    assert.equal(mr.enabled, false, `${seat.name} 渲染器应禁用`);
  }
});

test('hideSeatRenderers：禁用所有座位 MeshRenderer.enabled，保留节点 active，可重复调用', async () => {
  const { node, view } = await makeCar('Bus', 'Yellow');
  const seats = node.getChildByName('Seets')!;
  for (const seat of seats.children) {
    const mr = seat.getComponent(MeshRenderer) as any;
    assert.ok(mr, `${seat.name} 应有 MeshRenderer`);
    assert.equal(mr.enabled, false);
    assert.equal(seat.active, true);
  }
  // 主动开启后再次 init 应重新禁用（对象池复用路径）
  const first: any = seats.children[0].getComponent(MeshRenderer);
  first.enabled = true;
  view.init(state('c1', 'Bus', 'Red'));
  assert.equal(first.enabled, false);
  assert.doesNotThrow(() => CarView.hideSeatRenderers(null));
});

test('getCapacity 与 CAR_SPECS 一致：Sedan 4 / Minivan 6 / Bus 10', async () => {
  const sedan = await makeCar('Sedan', 'Blue');
  const minivan = await makeCar('Minivan', 'Red');
  const bus = await makeCar('Bus', 'Yellow');
  assert.equal(sedan.view.getCapacity(), CAR_SPECS.Sedan.seats);
  assert.equal(minivan.view.getCapacity(), CAR_SPECS.Minivan.seats);
  assert.equal(bus.view.getCapacity(), CAR_SPECS.Bus.seats);
  assert.equal(sedan.view.getSeatNode(3)!.name, 'Cube-003');
  assert.equal(bus.view.getSeatNode(9)!.name, 'Cube-009');
  assert.equal(sedan.view.getSeatNode(99), null);
});

test('setColor：切色只激活目标颜色；停车状态切色保持 top 隐藏；setBoardVisual/setParkedVisual 切换视觉', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  view.setColor('Red');
  const meshs = node.getChildByName('Meshs')!;
  assert.equal(meshs.getChildByName('Red')!.active, true);
  assert.equal(meshs.getChildByName('Blue')!.active, false);
  assert.equal(meshs.getChildByName('Red')!.children[0].active, true);
  assert.equal(view.color, 'Red');

  view.setParkedVisual();
  assert.equal(node.getChildByName('arrow')!.active, false);
  assert.equal(meshs.getChildByName('Red')!.children[0].active, false);
  approx(node.scale.x, 1.15);
  assert.equal(view.isParkedVisual, true);

  // 停车状态下切色：新颜色 top 也应隐藏
  view.setColor('Green');
  assert.equal(meshs.getChildByName('Green')!.active, true);
  assert.equal(meshs.getChildByName('Green')!.children[0].active, false);
  assert.equal(meshs.getChildByName('Red')!.active, false);

  view.setBoardVisual();
  assert.equal(node.getChildByName('arrow')!.active, true);
  assert.equal(meshs.getChildByName('Green')!.children[0].active, true);
  assert.equal(node.scale.x, 1);
  assert.equal(view.isParkedVisual, false);
});

test('playBlocked：前冲后回到原位，不改变最终位置与缩放', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  node.setPosition(2, 0, 3);
  node.setRotationFromEuler(0, 90, 0);
  assert.doesNotThrow(() => view.playBlocked(0.5));
  const p = node.getPosition();
  approx(p.x, 2);
  approx(p.z, 3);
  assert.equal(node.scale.x, 1);

  // 受控模式下确认动画被创建并产生中间位移
  getMock().tweenManual = true;
  view.playBlocked(0); // 小于 0.15 时按 0.15 计算
  assert.equal(getMock().tweenQueue.length, 1);
  getMock().flushTweens();
  const p2 = node.getPosition();
  approx(p2.x, 2);
  approx(p2.z, 3);
});

test('playMove：按路点移动世界坐标，结束后回调', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  const points = [new Vec3(1, 0.1, 2), new Vec3(3, 0.1, 4), new Vec3(5, 0.1, -1)];
  let done = 0;
  view.playMove(points, () => done++);
  assert.equal(done, 1);
  const wp = node.getWorldPosition();
  approx(wp.x, 5);
  approx(wp.z, -1);
  // 每段转向路点方向：最后一段 (3,0.1,4)→(5,0.1,-1)，dx=2,dz=-5
  approx(node.eulerAngles.y, (Math.atan2(2, -5) * 180) / Math.PI, 0.05);

  // 空路点直接回调
  let emptyDone = 0;
  view.playMove([], () => emptyDone++);
  assert.equal(emptyDone, 1);
});

test('durationFor：按距离计算时长并 clamp 到 [min,max]', () => {
  assert.equal(MOVE_SPEED, 16);
  assert.equal(MOVE_MIN_DURATION, 0.16);
  assert.equal(MOVE_MAX_DURATION, 0.55);
  assert.equal(durationFor(0, MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION), 0.16);
  assert.equal(durationFor(1, MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION), 0.16, '极短距离取下限');
  approx(durationFor(5, MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION), 5 / 16);
  assert.equal(durationFor(100, MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION), 0.55, '长距离取上限');
  assert.equal(durationFor(0, EXIT_SPEED, EXIT_MIN_DURATION, EXIT_MAX_DURATION), 0.35);
  assert.equal(durationFor(30, EXIT_SPEED, EXIT_MIN_DURATION, EXIT_MAX_DURATION), 0.8);
});

test('playMove / playExit：长距离段不再是固定 0.2/0.4，按时长 clamp 生成；finalRotY 与路点 rotY 生效', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  node.setPosition(0, 0, 0);
  const mock = getMock();
  mock.tweenManual = true;
  const wp = node.getWorldPosition();
  let done = 0;
  const p1 = new Vec3(wp.x + 3, wp.y, wp.z) as any;
  p1.rotY = 90; // 路点显式朝向优先于行进方向
  view.playMove([p1, new Vec3(wp.x + 20, wp.y, wp.z + 5)], () => done++, { finalRotY: -30 });
  const tw = mock.tweenQueue[0];
  const tos = tw._actions.filter((a: any) => a.type === 'to');
  const moves = tos.filter((a: any) => a.props && a.props.worldPosition);
  const aligns = tos.filter((a: any) => a.props && !a.props.worldPosition && a.props.eulerAngles);
  assert.equal(moves.length, 2, '两段位移');
  assert.equal(aligns.length, 1, '到达终点后原地回正一段');
  const d1 = durationFor(Math.hypot(3, 0, 0), MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION);
  const d2 = durationFor(Math.hypot(17, 0, 5), MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION);
  approx(moves[0].duration, d1);
  approx(moves[1].duration, d2);
  approx(moves[0].props.eulerAngles.y, 90, 0.001, '路点 rotY=90 应生效');
  assert.ok(moves[1].duration > moves[0].duration, '距离更长的段时长应更长');
  // 位移段朝向严格跟随运动方向（第二段 dx=17,dz=5），不再提前扭成 -30
  const heading2 = (Math.atan2(17, 5) * 180) / Math.PI;
  approx(moves[1].props.eulerAngles.y, heading2, 0.001, '行进中车头朝向应等于运动方向');
  // 原地回正段无位移、时长为 ALIGN_DURATION，终值与原朝向 -30 等价（可能表示为 330，走最短旋转方向）
  approx(aligns[0].duration, ALIGN_DURATION);
  const alignDiff = Math.abs((((aligns[0].props.eulerAngles.y - -30) % 360) + 540) % 360 - 180);
  assert.ok(alignDiff < 0.001, `回正目标应与 -30 等价，实际 ${aligns[0].props.eulerAngles.y}`);
  mock.flushTweens();
  assert.equal(done, 1);
  approx(node.getWorldPosition().x, wp.x + 20);
  const endDiff = Math.abs((((node.eulerAngles.y - -30) % 360) + 540) % 360 - 180);
  assert.ok(endDiff < 0.001, `最终朝向应与 -30 等价，实际 ${node.eulerAngles.y}`);
});

test('车头与运动方向一致：所有位移段 eulerAngles.y = 位移方向（或路点 rotY），回正段不位移', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  node.setPosition(0, 0, 0);
  const mock = getMock();
  mock.tweenManual = true;
  const start = node.getWorldPosition();
  const pts = [
    new Vec3(start.x + 4, start.y, start.z - 8),
    new Vec3(start.x + 4, start.y, start.z - 14),
    new Vec3(start.x - 4, start.y, start.z - 16),
  ];
  view.playMove(pts, () => {}, { finalRotY: -30 });
  const tw = mock.tweenQueue[0];
  const actions = tw._actions.filter((a: any) => a.type === 'to');
  let px = start.x;
  let pz = start.z;
  for (const act of actions) {
    if (act.props && act.props.worldPosition) {
      const wp = act.props.worldPosition;
      const dx = wp.x - px;
      const dz = wp.z - pz;
      const heading = (Math.atan2(dx, dz) * 180) / Math.PI;
      let diff = Math.abs(((act.props.eulerAngles.y - heading) % 360 + 540) % 360 - 180);
      assert.ok(diff < 0.01, `位移段朝向 ${act.props.eulerAngles.y} 应与运动方向 ${heading} 一致`);
      px = wp.x;
      pz = wp.z;
    } else if (act.props && act.props.eulerAngles) {
      // 回正段不包含位移属性
      assert.equal(act.props.worldPosition, undefined);
    }
  }
  mock.flushTweens();
  const diffEnd = Math.abs((((node.eulerAngles.y - -30) % 360) + 540) % 360 - 180);
  assert.ok(diffEnd < 0.001, `最终朝向应与 -30 等价，实际 ${node.eulerAngles.y}`);
});

test('playExit：位移段朝向与行驶方向一致（车位→马路行进方向 +z；沿马路 ±x）', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  node.setPosition(5, 0.1, -0.653);
  const mock = getMock();
  mock.tweenManual = true;
  let done = 0;
  view.playExit(() => done++);
  const tw = mock.tweenQueue[0];
  const moves = tw._actions.filter((a: any) => a.type === 'to' && a.props && a.props.worldPosition);
  assert.equal(moves.length, 2, '离场两段位移：到马路 + 沿马路开出画面');
  // 第一段从车位到马路：世界 dz>0，运动方向朝向 0°
  approx(moves[0].props.eulerAngles.y, 0, 0.01);
  // 第二段沿马路向右：朝向 90°
  approx(moves[1].props.eulerAngles.y, 90, 0.01);
  mock.flushTweens();
  assert.equal(done, 1);
  approx(node.getWorldPosition().x, 12.5, 1e-4);
});

test('playExit：按“车位→马路→就近侧开出画面”路线移动并回调（右/左终点）', async () => {
  const { node, view } = await makeCar('Sedan', 'Blue');
  // 模拟停在 0 号车位（世界 x=5, z=-0.653）
  node.setPosition(5, 0.1, -0.653);
  let done = 0;
  view.playExit(() => done++);
  assert.equal(done, 1);
  const wp = node.getWorldPosition();
  approx(wp.x, 12.5, 1e-4, '右半区车位从右侧 +12.5 开出画面');
  approx(wp.z, -11.4 + 15, 1e-4, '沿马路中心线世界 z=3.6');
  approx(wp.y, 0.1, 1e-5);
  approx(node.eulerAngles.y, 90, 1e-3, '沿马路向右行驶朝向 90');

  // 负 x 车位 → 从左侧 -12.5 开出，朝 -90
  const { node: leftNode, view: leftView } = await makeCar('Sedan', 'Red');
  leftNode.setPosition(-5, 0.1, -0.653);
  let doneL = 0;
  leftView.playExit(() => doneL++);
  assert.equal(doneL, 1);
  const wl = leftNode.getWorldPosition();
  approx(wl.x, -12.5, 1e-4);
  approx(wl.z, -11.4 + 15, 1e-4);
  approx(leftNode.eulerAngles.y, -90, 1e-3);
});

test('addPassenger：角色挂到正确座位、复位旋转、播放坐下动画、缩放 0.9 并回调', async () => {
  const { node, view } = await makeCar('Bus', 'Blue');
  await RoleView.preloadMaterials();
  const rolePrefab = await AssetsManager.loadPrefab('CarColorsCharacter', 'character_man');
  const roleNode = instantiate(rolePrefab) as Node;
  roleNode.addComponent(SkeletalAnimation);
  const roleView = roleNode.addComponent(RoleView);
  roleView.init('Blue');
  roleView.playWalk();
  roleNode.setRotationFromEuler(0, 45, 0);
  await flushPromises();

  let done = 0;
  view.addPassenger(roleNode, 2, () => done++);
  const seat = node.getChildByName('Seets')!.children[2];
  assert.equal(roleNode.parent, seat);
  assert.equal(done, 1);
  assert.equal(roleView.status, 'sit');
  const anim: any = roleNode.getComponent(SkeletalAnimation);
  assert.ok(['SitLaughing', 'SitTalking'].indexOf(anim.current) >= 0);
  approx(roleNode.getPosition().z, -0.1);
  approx(roleNode.scale.x, 0.9);
  approx(roleNode.eulerAngles.y, 0);

  // 座位不存在 / 角色为空时直接回调
  let d2 = 0;
  view.addPassenger(null, 0, () => d2++);
  assert.equal(d2, 1);
  let d3 = 0;
  view.addPassenger(roleNode, 99, () => d3++);
  assert.equal(d3, 1);
});

// GarageView：占位车重建、数量 Label3D、出车动画
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { instantiate, Node } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import {
  DISPENSE_DRIVE_DURATION,
  DISPENSE_EMERGE_DURATION,
  DISPENSE_MOUTH_OFFSET,
  DISPENSE_START_OFFSET,
  DISPENSE_TARGET_OFFSET,
  GarageView,
} from '../assets/scripts/game/GarageView';
import { GarageState } from '../assets/scripts/game/GameModel';
import { Label3D } from '../assets/scripts/game/Label3D';
import { GarageCarConfig } from '../assets/scripts/game/GameTypes';
import { getMock, installDefaultBundleLoader, resetMock } from './helpers';

const origWarn = console.warn;

beforeEach(() => {
  resetMock();
  AssetsManager.resetForTest();
  console.warn = () => {};
  installDefaultBundleLoader();
});

afterEach(() => {
  console.warn = origWarn;
});

function garageState(overrides: Partial<GarageState> = {}): GarageState {
  return {
    id: 'g0',
    x: 0,
    z: 10,
    rotY: 0,
    queue: [
      { type: 'Sedan', color: 'White' },
      { type: 'Bus', color: 'Pink' },
    ],
    total: 2,
    remaining: 2,
    busy: false,
    ...overrides,
  };
}

async function makeGarage(withParent = true): Promise<{ levels: Node; node: Node; view: GarageView }> {
  const levels = new Node('Levels');
  levels.setPosition(0, 0.1, 15);
  const prefab = await AssetsManager.loadPrefab('CarColorsCars', 'carbox');
  const node = instantiate(prefab) as Node;
  if (withParent) levels.addChild(node);
  node.setPosition(0, 0, 10);
  node.setRotationFromEuler(0, 0, 0);
  const view = node.addComponent(GarageView);
  return { levels, node, view };
}

function approx(a: number, b: number, eps = 1e-5) {
  assert.ok(Math.abs(a - b) <= eps, `期望 ${b}，实际 ${a}`);
}

test('init：清空占位车并按队列生成；tips/num 挂 Label3D 显示 total；setNumber 更新', async () => {
  const { node, view } = await makeGarage();
  const spawned: GarageCarConfig[] = [];
  const spawnedNodes: Node[] = [];
  view.init(garageState(), (cfg) => {
    spawned.push(cfg);
    const car = new Node(`${cfg.type}_${cfg.color}`);
    spawnedNodes.push(car);
    return car;
  });

  assert.equal(view.garageId, 'g0');
  assert.deepEqual(spawned, [
    { type: 'Sedan', color: 'White' },
    { type: 'Bus', color: 'Pink' },
  ]);
  const cars = node.getChildByName('cars')!;
  assert.equal(cars.children.length, 2, '8 个占位车应被清空后按配置重建');
  assert.equal(cars.children[0], spawnedNodes[0]);
  assert.equal(cars.children[1], spawnedNodes[1]);
  for (const c of cars.children) {
    assert.equal(c.getPosition().x, 0);
    assert.equal(c.getPosition().y, 0);
    assert.equal(c.getPosition().z, 0);
    assert.equal(c.active, false, '车库内未出库车辆不应参与渲染');
  }

  const numNode = node.getChildByPath('tips/num')!;
  const label = numNode.getComponent(Label3D);
  assert.ok(label, 'tips/num 应挂 Label3D');
  assert.equal(label!.string, '2');
  assert.equal(view.number, 2);
  assert.equal(view.getNumberText(), '2');

  view.setNumber(1);
  assert.equal(label!.string, '1');
  view.setNumber(0);
  assert.equal(label!.string, '0');
  assert.equal(view.getNumberText(), '0');
});

test('playDispense：车脱离车库父节点（保持层级为 Levels）、飞向 车库世界坐标 + forward*7、转向 rotY+180 并回调', async () => {
  const { levels, node, view } = await makeGarage();
  view.init(garageState(), (cfg) => new Node(`${cfg.type}_${cfg.color}`));
  const cars = node.getChildByName('cars')!;
  const carNode = cars.children[0];

  let done = 0;
  assert.equal(carNode.active, false, '出车前在车库内隐藏');
  view.playDispense(carNode, () => done++);
  assert.equal(done, 1);
  assert.equal(carNode.active, true, '出车时应恢复激活参与渲染');
  assert.equal(carNode.parent, levels, '出车后应挂到车库的父节点 Levels');
  const wp = carNode.getWorldPosition();
  // Levels 世界 (0,0.1,15) + 车库本地 (0,0,10) = (0,0.1,25)；gDir=(0,-1) → 终点 (0,0.1,18)
  approx(wp.x, 0);
  approx(wp.y, 0.1);
  approx(wp.z, 18);
  approx(carNode.eulerAngles.y, 180);
});

test('playDispense：分段动画从车库内起点 → 车库口 → +7 停稳，使用 Levels 局部坐标且 quadIn→quadOut', async () => {
  const { levels, node, view } = await makeGarage();
  view.init(garageState(), (cfg) => new Node(`${cfg.type}_${cfg.color}`));
  const cars = node.getChildByName('cars')!;
  const carNode = cars.children[0];

  const mock = getMock();
  mock.tweenManual = true;
  let done = 0;
  view.playDispense(carNode, () => done++);
  assert.equal(done, 0, '手动 tween 模式尚未完成');
  assert.equal(carNode.parent, levels);
  assert.equal(carNode.active, true, '设置好起点后再激活，避免闪到旧位置');
  // 起点：车库局部 (0,0,10) + dir(0,-1)*START(-0.45) => z=10.45；世界 z=15+10.45
  approx(carNode.getPosition().z, node.position.z + -1 * DISPENSE_START_OFFSET);
  approx(carNode.getWorldPosition().z, 15 + node.position.z + -1 * DISPENSE_START_OFFSET);

  const tw = mock.tweenQueue[0];
  const tos = tw._actions.filter((a: any) => a.type === 'to');
  assert.equal(tos.length, 2, '出车应为两段：出库段 + 驶出段');
  approx(tos[0].duration, DISPENSE_EMERGE_DURATION);
  approx(tos[1].duration, DISPENSE_DRIVE_DURATION);
  assert.equal(tos[0].opts.easing, 'quadIn');
  assert.equal(tos[1].opts.easing, 'quadOut');
  approx(tos[0].props.position.z, node.position.z + -1 * DISPENSE_MOUTH_OFFSET);
  approx(tos[1].props.position.z, node.position.z + -1 * DISPENSE_TARGET_OFFSET);

  mock.flushTweens();
  assert.equal(done, 1);
  approx(carNode.getPosition().z, node.position.z + -1 * DISPENSE_TARGET_OFFSET);
  approx(carNode.getWorldPosition().z, 18);
});

test('playDispense：rotY=90 时出车方向为 -x（终点 x = 车库世界 x - 7），朝向北向 270', async () => {
  const { node, view } = await makeGarage();
  node.setRotationFromEuler(0, 90, 0);
  view.init(garageState(), (cfg) => new Node(`${cfg.type}_${cfg.color}`));
  const carNode = node.getChildByName('cars')!.children[0];
  view.playDispense(carNode, () => {});
  const wp = carNode.getWorldPosition();
  approx(wp.x, -7);
  approx(wp.z, 25);
  approx(carNode.eulerAngles.y, 270);
});

test('playDispense：空节点/已销毁节点安全回调 onDone', async () => {
  const { view } = await makeGarage();
  let a = 0;
  assert.doesNotThrow(() => view.playDispense(null, () => a++));
  assert.equal(a, 1);
  let b = 0;
  const dead = new Node('dead');
  dead.destroy();
  assert.doesNotThrow(() => view.playDispense(dead, () => b++));
  assert.equal(b, 1);
});

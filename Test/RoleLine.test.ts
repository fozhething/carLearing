// RoleLine：乘客队列同步、走位、队首到达通知、消费队首、清理
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Node } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { CarColor } from '../assets/scripts/game/GameTypes';
import { RoleLine } from '../assets/scripts/game/RoleLine';
import { RoleView } from '../assets/scripts/game/RoleView';
import { installDefaultBundleLoader, resetMock } from './helpers';

const origWarn = console.warn;

beforeEach(() => {
  resetMock();
  AssetsManager.resetForTest();
  RoleView.resetForTest();
  console.warn = () => {};
  installDefaultBundleLoader();
});

afterEach(() => {
  console.warn = origWarn;
});

function makeLine(colors?: CarColor[], speed = 4) {
  const root = new Node('Roles');
  let spawned = 0;
  const ready: number[] = [];
  const line = new RoleLine({
    rolesRoot: root,
    spawnRole: () => {
      spawned++;
      const n = new Node('role');
      n.addComponent(RoleView);
      return n;
    },
    onFrontReady: () => ready.push(1),
    speed,
  });
  if (colors) line.sync(colors);
  return { root, line, ready, getSpawned: () => spawned };
}

function colorOf(node: Node): CarColor | null {
  const v = node.getComponent(RoleView);
  return v ? v.color : null;
}

test('sync：最多显示 31 个角色（MAX_VISIBLE_ROLES），颜色顺序与队列一致，出生位置 z = -6 - index*2', () => {
  const queue: CarColor[] = [];
  const palette: CarColor[] = ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink', 'Purple', 'Brown'];
  for (let i = 0; i < 40; i++) queue.push(palette[i % palette.length]);
  const { root, line } = makeLine(queue);
  assert.equal(line.count, 31);
  assert.equal(root.children.length, 31);
  const nodes = line.getNodes();
  for (let i = 0; i < 31; i++) {
    assert.equal(colorOf(nodes[i]), queue[i], `第 ${i} 个角色颜色`);
    assert.equal(nodes[i].active, true);
    assert.equal(nodes[i].getPosition().z, -6 - i * 2, `第 ${i} 个角色出生 z`);
  }
  assert.equal(line.isFrontReady(), false);
});

test('update：队首走到 (0,0,0.2) 触发一次 onFrontReady；后续角色前移到各自目标位', () => {
  const { line, ready } = makeLine(['Blue', 'Red', 'Green'], 4);
  const nodes = line.getNodes();
  // 前端从 -6 出发，速度 4/s：dt=2 → +8 → clamp 到 0.2
  line.update(2);
  assert.ok(Math.abs(nodes[0].getPosition().z - 0.2) < 1e-6, `front z=${nodes[0].getPosition().z}`);
  assert.equal(ready.length, 1);
  assert.equal(line.isFrontReady(), true);
  // 第 2 个角色目标 -1.3：-8 + 8 = 0 → clamp 到 -1.3
  assert.ok(Math.abs(nodes[1].getPosition().z - -1.3) < 1e-6, `n1 z=${nodes[1].getPosition().z}`);
  // 第 3 个角色目标 -2.8：-10 + 8 = -2 → clamp 到 -2.8
  assert.ok(Math.abs(nodes[2].getPosition().z - -2.8) < 1e-6, `n2 z=${nodes[2].getPosition().z}`);

  // 再次 update 不会重复通知
  line.update(1);
  assert.equal(ready.length, 1);
  assert.ok(Math.abs(nodes[0].getPosition().z - 0.2) < 1e-6, `front z after=${nodes[0].getPosition().z}`);
  assert.ok(Math.abs(nodes[2].getPosition().z - -2.8) < 1e-6, `n2 z after=${nodes[2].getPosition().z}`);
});

test('update：分步走位（每帧 dt 小）也能逐渐到达并只通知一次', () => {
  const { line, ready } = makeLine(['Blue'], 4);
  const front = line.getFrontNode()!;
  line.update(0.5); // -6 -> -4
  assert.ok(Math.abs(front.getPosition().z - -4) < 1e-6);
  assert.equal(ready.length, 0);
  for (let i = 0; i < 20; i++) line.update(0.1);
  assert.ok(Math.abs(front.getPosition().z - 0.2) < 1e-6);
  assert.equal(ready.length, 1);
  line.update(0.1);
  assert.equal(ready.length, 1);
});

test('consumeFront：取走队首并重置到达状态；sync 更新剩余角色颜色，新队首再次走到上车点触发回调', () => {
  const { root, line, ready } = makeLine(['Blue', 'Red', 'Green']);
  line.update(2);
  assert.equal(ready.length, 1);
  const nodes = line.getNodes();

  const front = line.consumeFront();
  assert.equal(front, nodes[0]);
  assert.equal(line.count, 2);
  assert.equal(line.isFrontReady(), false);

  // 队列前移：模型已 shift，剩余应为 Red、Green（与剩余节点颜色一致）
  line.sync(['Red', 'Green']);
  assert.equal(line.count, 2);
  assert.equal(root.children.length, 2, '不应额外创建节点');
  assert.equal(colorOf(line.getNodes()[0]), 'Red');
  assert.equal(colorOf(line.getNodes()[1]), 'Green');

  line.update(2);
  assert.equal(ready.length, 2, '新队首到达后应再次触发 onFrontReady');
  assert.ok(Math.abs(line.getNodes()[0].getPosition().z - 0.2) < 1e-6);
});

test('sync：队列变化时更新颜色；节点不足时补建、过多时销毁多余节点', () => {
  const { line } = makeLine(['Blue', 'Red', 'Green']);
  const oldNodes = line.getNodes();
  line.sync(['Yellow']);
  assert.equal(line.count, 1);
  assert.equal(colorOf(line.getNodes()[0]), 'Yellow');
  assert.equal(oldNodes[1].isValid, false, '多余节点应被销毁');
  assert.equal(oldNodes[2].isValid, false);

  line.sync(['Yellow', 'Pink', 'Brown']);
  assert.equal(line.count, 3);
  assert.equal(colorOf(line.getNodes()[0]), 'Yellow');
  assert.equal(colorOf(line.getNodes()[1]), 'Pink');
  assert.equal(colorOf(line.getNodes()[2]), 'Brown');
  // 新节点出生位置
  assert.equal(line.getNodes()[1].getPosition().z, -8);
  assert.equal(line.getNodes()[2].getPosition().z, -10);
});

test('sync([]) 清空角色并重置到达状态；clear 销毁全部节点', () => {
  const { root, line, ready } = makeLine(['Blue', 'Red']);
  line.update(2);
  assert.equal(ready.length, 1);
  line.sync([]);
  assert.equal(line.count, 0);
  assert.equal(root.children.length, 0);
  assert.equal(line.isFrontReady(), false);

  line.sync(['Blue', 'Red']);
  const nodes = line.getNodes();
  line.clear();
  assert.equal(line.count, 0);
  assert.equal(nodes[0].isValid, false);
  assert.equal(nodes[1].isValid, false);
  assert.doesNotThrow(() => line.update(1));
  assert.equal(line.consumeFront(), null);
});

test('sync 支持自定义 maxVisible；空队列 update 无副作用', () => {
  const { line, ready } = makeLine(undefined, 2);
  line.update(1);
  assert.equal(ready.length, 0);
  const colors: CarColor[] = ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink'];
  line.sync(colors, 5);
  assert.equal(line.count, 5);
  assert.equal(RoleLine.targetZ(0), 0.2);
  assert.equal(RoleLine.targetZ(2), 0.2 - 3);
});

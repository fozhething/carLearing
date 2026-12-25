// RoleLine：乘客队列同步、走位、队首到达通知、消费队首、清理
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Node, SkeletalAnimation } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { CarColor } from '../assets/scripts/game/GameTypes';
import { RoleLine, ROLE_WALK_SPEED } from '../assets/scripts/game/RoleLine';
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

test('sync：最多显示 31 个角色（MAX_VISIBLE_ROLES），颜色顺序一致，出生在第一个门内 (-10, -6-index*2)', () => {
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
    assert.equal(nodes[i].getPosition().x, -10, `第 ${i} 个角色出生 x`);
    assert.equal(nodes[i].getPosition().z, -6 - i * 2, `第 ${i} 个角色出生 z`);
  }
  assert.equal(line.isFrontReady(), false);
});

test('targetPosition：前 8 个沿 x 横排（间距 1.4），其余沿门口列 (-10) 向门内排', () => {
  const close = (actual: { x: number; z: number }, ex: number, ez: number) => {
    assert.ok(Math.abs(actual.x - ex) < 1e-6, `x 期望 ${ex}，实际 ${actual.x}`);
    assert.ok(Math.abs(actual.z - ez) < 1e-6, `z 期望 ${ez}，实际 ${actual.z}`);
  };
  close(RoleLine.targetPosition(0), 0, 0.2);
  close(RoleLine.targetPosition(1), -1.4, 0.2);
  close(RoleLine.targetPosition(7), -9.8, 0.2);
  close(RoleLine.targetPosition(8), -10, 0.2 - 0.8);
  close(RoleLine.targetPosition(14), -10, 0.2 - 7 * 0.8);
  assert.equal(RoleLine.targetZ(2), 0.2);
});

test('update：队首沿 L 形路径走到 (0,0,0.2) 触发一次 onFrontReady；后续角色到各自排队位并转向 +x', () => {
  const { line, ready } = makeLine(['Blue', 'Red', 'Green'], 4);
  const nodes = line.getNodes();
  // 速度 4/s，dt=5 → 步长 20：队首先 z 6.2 再 x 10，总 16.2 到达 (0,0.2)
  line.update(5);
  const p0 = nodes[0].getPosition();
  assert.ok(Math.abs(p0.x - 0) < 1e-6, `front x=${p0.x}`);
  assert.ok(Math.abs(p0.z - 0.2) < 1e-6, `front z=${p0.z}`);
  assert.equal(ready.length, 1);
  assert.equal(line.isFrontReady(), true);
  assert.ok(Math.abs(nodes[0].eulerAngles.y - 90) < 1e-4, '前排角色朝向 +x');

  // 第 2 个目标 (-1.4, 0.2)：出生 (-10,-8)，先 z 8.2 再 x 8.6
  const p1 = nodes[1].getPosition();
  assert.ok(Math.abs(p1.x - -1.4) < 1e-6, `n1 x=${p1.x}`);
  assert.ok(Math.abs(p1.z - 0.2) < 1e-6, `n1 z=${p1.z}`);
  // 第 3 个目标 (-2.8, 0.2)
  const p2 = nodes[2].getPosition();
  assert.ok(Math.abs(p2.x - -2.8) < 1e-6, `n2 x=${p2.x}`);
  assert.ok(Math.abs(p2.z - 0.2) < 1e-6, `n2 z=${p2.z}`);

  // 再次 update 不会重复通知
  line.update(1);
  assert.equal(ready.length, 1);
  const p0b = nodes[0].getPosition();
  assert.ok(Math.abs(p0b.x) < 1e-6 && Math.abs(p0b.z - 0.2) < 1e-6);
});

test('update：分步走位（每帧 dt 小）也能沿门列→前排逐步到达并只通知一次', () => {
  const { line, ready } = makeLine(['Blue'], 4);
  const front = line.getFrontNode()!;
  line.update(0.5); // (-10,-6) → (-10,-4)
  assert.ok(Math.abs(front.getPosition().x - -10) < 1e-6);
  assert.ok(Math.abs(front.getPosition().z - -4) < 1e-6);
  assert.equal(ready.length, 0);
  // 继续 2s：z 先到 0.2，剩余步长开始沿 +x 走
  line.update(2);
  assert.ok(Math.abs(front.getPosition().z - 0.2) < 1e-6);
  assert.ok(front.getPosition().x > -10 && front.getPosition().x < 0);
  assert.equal(ready.length, 0);
  for (let i = 0; i < 30; i++) line.update(0.1);
  assert.ok(Math.abs(front.getPosition().x - 0) < 1e-6);
  assert.ok(Math.abs(front.getPosition().z - 0.2) < 1e-6);
  assert.equal(ready.length, 1);
  line.update(0.1);
  assert.equal(ready.length, 1);
});

test('consumeFront：取走队首并重置到达状态；后续角色向右补齐车位，新队首触发回调', () => {
  const { root, line, ready } = makeLine(['Blue', 'Red', 'Green']);
  line.update(5);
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

  // 原 index1 (-1.4,0.2) → 新 index0 (0,0.2)；原 index2 (-2.8,0.2) → 新 index1 (-1.4,0.2)
  line.update(2);
  assert.equal(ready.length, 2, '新队首到达后应再次触发 onFrontReady');
  const p0 = line.getNodes()[0].getPosition();
  assert.ok(Math.abs(p0.x) < 1e-6 && Math.abs(p0.z - 0.2) < 1e-6, `new front=(${p0.x},${p0.z})`);
  const p1 = line.getNodes()[1].getPosition();
  assert.ok(Math.abs(p1.x - -1.4) < 1e-6 && Math.abs(p1.z - 0.2) < 1e-6);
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
  // 新节点出生位置：第一个门内
  assert.equal(line.getNodes()[1].getPosition().x, -10);
  assert.equal(line.getNodes()[1].getPosition().z, -8);
  assert.equal(line.getNodes()[2].getPosition().x, -10);
  assert.equal(line.getNodes()[2].getPosition().z, -10);
});

test('sync([]) 清空角色并重置到达状态；clear 销毁全部节点；支持 recycleRole 回收', () => {
  const { root, line, ready } = makeLine(['Blue', 'Red']);
  line.update(5);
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

  // 自定义 recycleRole：缩短/清空时交给回收回调而不是销毁
  const recycled: Node[] = [];
  const root2 = new Node('Roles');
  const line2 = new RoleLine({
    rolesRoot: root2,
    spawnRole: () => new Node('role'),
    recycleRole: (n) => recycled.push(n),
  });
  line2.sync(['Blue', 'Red', 'Green']);
  const n0 = line2.getNodes()[0];
  line2.sync(['Blue']);
  assert.equal(recycled.length, 2, '缩短时回收 2 个');
  line2.clear();
  assert.equal(recycled.length, 3, '清空时再回收 1 个');
  assert.equal(n0.isValid, true, '回收模式下不销毁节点');
  assert.equal(root2.children.length, 0);
});

test('走位动画联动：移动时播放 Run（walk），到达停下后切换待机动画（idle）', () => {
  const root = new Node('Roles');
  const line = new RoleLine({
    rolesRoot: root,
    spawnRole: () => {
      const n = new Node('role');
      n.addComponent(SkeletalAnimation);
      return n;
    },
    speed: 4,
  });
  line.sync(['Blue']);
  const node = line.getFrontNode()!;
  const view = node.getComponent(RoleView)!;
  const anim: any = node.getComponent(SkeletalAnimation)!;
  assert.equal(ViewStatus(view), 'idle', '生成时待机');
  line.update(0.5);
  assert.equal(view.status, 'walk', '移动中切换行走');
  assert.equal(anim.current, 'Run');
  line.update(5);
  assert.equal(view.status, 'idle', '到达目标后切回待机');
  assert.ok(['Idle', 'SadIdle', 'HappyIdle', 'HappyIdle1'].indexOf(anim.current) >= 0);
  line.clear();
});

function ViewStatus(v: RoleView): string {
  return v.status;
}

test('未传 speed 时使用默认走位速度 ROLE_WALK_SPEED（12）：队首按 L 形路径更快到位', () => {
  assert.equal(ROLE_WALK_SPEED, 12);
  const root = new Node('Roles');
  const ready: number[] = [];
  const line = new RoleLine({
    rolesRoot: root,
    spawnRole: () => new Node('role'),
    onFrontReady: () => ready.push(1),
  });
  line.sync(['Blue']);
  const front = line.getFrontNode()!;
  // 出生 (-10,-6)，1s 走 12：先沿 +z 走 6.2 到 z=0.2，剩余 5.8 沿 +x → x=-4.2
  line.update(1);
  const p = front.getPosition();
  assert.ok(Math.abs(p.z - 0.2) < 1e-6, `z=${p.z}`);
  assert.ok(Math.abs(p.x + 4.2) < 1e-6, `x=${p.x}`);
  assert.equal(ready.length, 0);
  // 再 1s（剩余 4.2）到达上车点 (0,0,0.2) 并通知一次
  line.update(1);
  assert.ok(Math.abs(front.getPosition().x) < 1e-6 && Math.abs(front.getPosition().z - 0.2) < 1e-6);
  assert.equal(ready.length, 1);
  line.clear();
});

test('sync 支持自定义 maxVisible；空队列 update 无副作用', () => {
  const { line, ready } = makeLine(undefined, 2);
  line.update(1);
  assert.equal(ready.length, 0);
  const colors: CarColor[] = ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink'];
  line.sync(colors, 5);
  assert.equal(line.count, 5);
});

// ParkingsView：8 车位状态/锁图标/锚点/停车挂载与重置
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { find, Node } from 'cc';
import { ParkingsView } from '../assets/scripts/game/ParkingsView';
import { makeScene, resetMock } from './helpers';

beforeEach(() => {
  resetMock();
  makeScene();
});

function approx(a: number, b: number, eps = 1e-6) {
  assert.ok(Math.abs(a - b) <= eps, `期望 ${b}，实际 ${a}`);
}

function spriteOf(slot: Node): Node {
  return slot.children[0];
}

test('bind：缓存 8 个 slot 节点；getSlotNode 越界返回 null', () => {
  const pv = new ParkingsView();
  pv.bind(find('Scene/Parkings'));
  for (let i = 0; i < 8; i++) assert.ok(pv.getSlotNode(i), `slot ${i}`);
  assert.equal(pv.getSlotNode(8), null);
  assert.equal(pv.getSlotNode(-1), null);
  assert.doesNotThrow(() => pv.bind(null));
  assert.equal(pv.getSlotNode(0), null);
});

test('resetAll：0..3 为 empty（park-001 显示、无锁），4..7 为 lock（park-001 隐藏、锁图标显示）', () => {
  const pv = new ParkingsView();
  pv.bind(find('Scene/Parkings'));
  pv.resetAll();
  for (let i = 0; i < 8; i++) {
    const slot = pv.getSlotNode(i)!;
    const sprite = spriteOf(slot);
    const base = sprite.getChildByName('park-001')!;
    assert.ok(base);
    if (i < 4) {
      assert.equal(slot.name, 'empty');
      assert.equal(base.active, true);
    } else {
      assert.equal(slot.name, 'lock');
      assert.equal(base.active, false);
      const lock = sprite.children.find((c: Node) => c.name !== 'park-001');
      assert.ok(lock, `slot ${i} 应有锁图标节点`);
      assert.equal(lock!.active, true);
    }
  }
});

test('setState：inuse / empty / locked 切换 name 与 park-001、锁图标显隐', () => {
  const pv = new ParkingsView();
  pv.bind(find('Scene/Parkings'));
  pv.resetAll();

  pv.setState(1, 'inuse');
  assert.equal(pv.getSlotNode(1)!.name, 'inuse');
  assert.equal(spriteOf(pv.getSlotNode(1)!).getChildByName('park-001')!.active, true);

  // 解锁 4 号位：empty，锁隐藏，底图显示
  pv.setState(4, 'empty');
  const slot4 = pv.getSlotNode(4)!;
  assert.equal(slot4.name, 'empty');
  const sprite4 = spriteOf(slot4);
  assert.equal(sprite4.getChildByName('park-001')!.active, true);
  assert.equal(sprite4.getChildByName('park-002')!.active, false);

  // VIP 车位重新锁定
  pv.setState(7, 'locked');
  const slot7 = pv.getSlotNode(7)!;
  assert.equal(slot7.name, 'lock');
  assert.equal(spriteOf(slot7).getChildByName('park-001')!.active, false);
  assert.equal(spriteOf(slot7).getChildByName('park-004')!.active, true);
});

test('getAnchorWorldPos：各车位锚点为 sprite 世界坐标（x=5,3,1,-1,-3,-5,-7,7；z≈-0.653）', () => {
  const pv = new ParkingsView();
  pv.bind(find('Scene/Parkings'));
  const xs = [5, 3, 1, -1, -3, -5, -7, 7];
  for (let i = 0; i < 8; i++) {
    const p = pv.getAnchorWorldPos(i);
    approx(p.x, xs[i], 1e-6);
    approx(p.z, -0.653, 1e-6);
  }
  const zero = pv.getAnchorWorldPos(99);
  assert.deepEqual([zero.x, zero.y, zero.z], [0, 0, 0]);
});

test('addCarNode：车挂到对应 slot 并对齐锚点；resetAll 清理 slot 下旧车并恢复状态', () => {
  const pv = new ParkingsView();
  pv.bind(find('Scene/Parkings'));
  pv.resetAll();
  const car = new Node('car_c0');
  pv.addCarNode(2, car);
  const slot2 = pv.getSlotNode(2)!;
  assert.equal(car.parent, slot2);
  const wp = car.getWorldPosition();
  approx(wp.x, 1, 1e-6);
  approx(wp.z, -0.653, 1e-6);
  assert.equal(slot2.children.length, 2);

  pv.setState(2, 'inuse');
  pv.resetAll();
  assert.equal(car.isValid, false, '旧车节点应被销毁');
  assert.equal(slot2.children.length, 1, '只剩 sprite');
  assert.equal(slot2.name, 'empty');
});

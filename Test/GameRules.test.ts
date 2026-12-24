// GameRules：纯数学规则函数（前向 / 射线 vs OBB / 道路边界 / 洗牌 / 角度归一）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Bounds2D,
  Obb2D,
  carForward,
  garageForward,
  normalizeDeg,
  pointInObb,
  rayToBounds,
  rayVsObb,
  shuffleInPlace,
} from '../assets/scripts/game/GameRules';
import { ROAD_BOUNDS } from '../assets/scripts/game/GameConstants';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const SQRT1_2 = Math.SQRT1_2;

function approx(actual: number | null, expected: number, eps = 1e-6, msg = '') {
  assert.ok(actual !== null, `期望得到数字，实际为 null ${msg}`);
  assert.ok(
    Math.abs((actual as number) - expected) <= eps,
    `${msg} 期望 ${expected}，实际 ${actual}`
  );
}

// ---------------------------------------------------------------------------
// 角度与方向
// ---------------------------------------------------------------------------
test('normalizeDeg 归一到 [0, 360) 且不产生 -0', () => {
  assert.equal(normalizeDeg(0), 0);
  assert.equal(normalizeDeg(360), 0);
  assert.equal(normalizeDeg(720), 0);
  assert.equal(normalizeDeg(-360), 0);
  assert.ok(Object.is(normalizeDeg(-360), 0));
  assert.ok(Object.is(normalizeDeg(-0), 0));
  assert.equal(normalizeDeg(-90), 270);
  assert.equal(normalizeDeg(450), 90);
  assert.equal(normalizeDeg(-45), 315);
  assert.equal(normalizeDeg(359.5), 359.5);
  assert.equal(normalizeDeg(180), 180);
});

test('carForward：前向为本地 +Z，方向 (sin, cos)', () => {
  approx(carForward(0).x, 0);
  approx(carForward(0).z, 1);
  approx(carForward(90).x, 1);
  approx(carForward(90).z, 0);
  approx(carForward(180).x, 0);
  approx(carForward(180).z, -1);
  approx(carForward(270).x, -1);
  approx(carForward(270).z, 0);
  approx(carForward(45).x, SQRT1_2);
  approx(carForward(45).z, SQRT1_2);
  approx(carForward(-45).x, -SQRT1_2);
  approx(carForward(-45).z, SQRT1_2);
});

test('garageForward：出车方向为节点 forward，即 (-sin, -cos)', () => {
  approx(garageForward(0).x, 0);
  approx(garageForward(0).z, -1);
  approx(garageForward(90).x, -1);
  approx(garageForward(90).z, 0);
  approx(garageForward(180).x, 0);
  approx(garageForward(180).z, 1);
  approx(garageForward(270).x, 1);
  approx(garageForward(270).z, 0);
  approx(garageForward(-45).x, SQRT1_2);
  approx(garageForward(-45).z, -SQRT1_2);
});

// ---------------------------------------------------------------------------
// 射线 vs OBB
// ---------------------------------------------------------------------------
function box(overrides: Partial<Obb2D> = {}): Obb2D {
  return { x: 0, z: 0, halfWidth: 0.6, halfLen: 1.4, rotY: 0, ...overrides };
}

test('rayVsObb：轴对齐矩形正面命中，返回最近交点距离', () => {
  // 盒子 z ∈ [-1.4, 1.4]，x ∈ [-0.6, 0.6]；射线从 (0,-5) 向 +Z
  approx(rayVsObb(0, -5, 0, 1, box()), 3.6);
  // 从 (0, 5) 向 -Z
  approx(rayVsObb(0, 5, 0, -1, box()), 3.6);
  // 从侧面 (-5, 0) 向 +X
  approx(rayVsObb(-5, 0, 1, 0, box()), 4.4);
  // 从 (0, 0) 向 +X（内部出发也会返回 0）
  approx(rayVsObb(-5, 0.5, 1, 0, box()), 4.4);
});

test('rayVsObb：平行未命中 / 盒在射线后方返回 null', () => {
  // 横向偏移 0.8 > halfWidth 0.6
  assert.equal(rayVsObb(0.8, -5, 0, 1, box()), null);
  // 盒在射线后方
  assert.equal(rayVsObb(0, 5, 0, 1, box()), null);
  // 平行且 z 方向完全错开
  assert.equal(rayVsObb(-5, 5, 1, 0, box()), null);
});

test('rayVsObb：横向刚好在边界内仍命中', () => {
  approx(rayVsObb(0.5, -5, 0, 1, box()), 3.6);
  approx(rayVsObb(-0.5, -5, 0, 1, box()), 3.6);
});

test('rayVsObb：colliderCenterZ 偏移沿局部 +Z 生效', () => {
  // rotY=0 时中心 z 偏移 +0.5 → 盒 z ∈ [-0.9, 1.9]
  approx(rayVsObb(0, -5, 0, 1, box({ colliderCenterZ: 0.5 })), 4.1);
  // rotY=180 时局部 +Z 指向世界 -Z → 中心 z 偏移 -0.5
  approx(rayVsObb(0, 5, 0, -1, box({ rotY: 180, colliderCenterZ: 0.5 })), 4.1);
});

test('rayVsObb：45° 旋转矩形命中', () => {
  // 盒子半宽 0.6、半长 2.0、旋转 45°，从 (0,-5) 向 +Z：命中局部 x=0.6 边界
  const t = rayVsObb(0, -5, 0, 1, { x: 0, z: 0, halfWidth: 0.6, halfLen: 2.0, rotY: 45 });
  approx(t, 4.1515, 1e-3);
});

test('rayVsObb：45° 斜向射线命中', () => {
  // 轴对齐盒子 x∈[-0.6,0.6] z∈[-1.4,1.4]，射线从 (-5,-5) 沿 45° 前进，交于角 (x=z=-0.6)
  const t = rayVsObb(-5, -5, SQRT1_2, SQRT1_2, box());
  approx(t, 4.4 / SQRT1_2, 1e-4); // ≈ 6.2225
});

test('rayVsObb：起点位于盒内返回 0（且不是 -0）', () => {
  const t = rayVsObb(0, 0, 0, 1, box());
  assert.equal(t, 0);
  assert.ok(Object.is(t, 0));
});

// ---------------------------------------------------------------------------
// 道路边界
// ---------------------------------------------------------------------------
const bounds: Bounds2D = { ...ROAD_BOUNDS };

test('rayToBounds：从场内出发到离开矩形的正距离', () => {
  approx(rayToBounds(0, 0, 0, 1, bounds), bounds.maxZ);
  approx(rayToBounds(0, 0, 0, -1, bounds), -bounds.minZ);
  approx(rayToBounds(0, 0, 1, 0, bounds), bounds.maxX);
  approx(rayToBounds(0, 0, -1, 0, bounds), -bounds.minX);
  // 45° 斜向先撞到 x=maxX 边界：10 / (√2/2) ≈ 14.1421
  approx(rayToBounds(0, 0, SQRT1_2, SQRT1_2, bounds), 10 / SQRT1_2, 1e-6);
});

test('rayToBounds：起点在边界外或方向上无出口返回 0', () => {
  assert.equal(rayToBounds(-20, 0, 1, 0, bounds), 0);
  assert.equal(rayToBounds(0, 50, 0, -1, bounds), 0);
  assert.equal(rayToBounds(20, 0, 1, 0, bounds), 0);
  // 起点在边界上且朝外
  const t = rayToBounds(10, 0, 1, 0, bounds);
  assert.equal(t, 0);
  assert.ok(Object.is(t, 0));
  // 零方向向量
  assert.equal(rayToBounds(0, 0, 0, 0, bounds), 0);
});

// ---------------------------------------------------------------------------
// 洗牌
// ---------------------------------------------------------------------------
test('shuffleInPlace：确定性 rng=0 时按 Fisher–Yates 得到可预测结果', () => {
  const arr = [1, 2, 3, 4, 5];
  const out = shuffleInPlace(arr, () => 0);
  assert.equal(out, arr, '原地修改并返回同一数组');
  assert.deepEqual(arr, [2, 3, 4, 5, 1]);
});

test('shuffleInPlace：rng=0.999 或返回 1 时顺序不变，且是原数组的排列', () => {
  const a = [1, 2, 3, 4, 5];
  shuffleInPlace(a, () => 0.999);
  assert.deepEqual(a, [1, 2, 3, 4, 5]);

  const b = [1, 2, 3, 4, 5];
  shuffleInPlace(b, () => 1); // 边界值 floor(1*(i+1)) 会被钳制到 i
  assert.deepEqual(b, [1, 2, 3, 4, 5]);

  const c = ['a', 'b', 'c', 'd'];
  const seq = [0.1, 0.7, 0.4];
  let idx = 0;
  shuffleInPlace(c, () => seq[idx++ % seq.length]);
  assert.deepEqual([...c].sort(), ['a', 'b', 'c', 'd']);
});

test('shuffleInPlace：空数组与单元素数组安全', () => {
  assert.deepEqual(shuffleInPlace([], () => 0), []);
  assert.deepEqual(shuffleInPlace([9], () => 0), [9]);
});

// ---------------------------------------------------------------------------
// pointInObb（纯数学点选）
// ---------------------------------------------------------------------------
function localPoint(box: Obb2D, lx: number, lz: number): { x: number; z: number } {
  const rad = (box.rotY * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const cz = box.colliderCenterZ || 0;
  const cx = box.x + sin * cz;
  const czW = box.z + cos * cz;
  // 世界 = 中心 + lx*(cos,-sin) + lz*(sin,cos)
  return { x: cx + lx * cos + lz * sin, z: czW - lx * sin + lz * cos };
}

test('pointInObb：rotY=0 中心/边缘内/边缘外/margin 扩张', () => {
  const box: Obb2D = { x: 0, z: 0, halfWidth: 1, halfLen: 2, rotY: 0 };
  assert.equal(pointInObb(0, 0, box), true);
  assert.equal(pointInObb(1, 2, box), true, '贴边应命中（容差）');
  assert.equal(pointInObb(-1, -2, box), true);
  assert.equal(pointInObb(0.99, 1.99, box), true);
  assert.equal(pointInObb(1.01, 0, box), false);
  assert.equal(pointInObb(0, 2.01, box), false);
  assert.equal(pointInObb(1.08, 0, box, 0.1), true, 'margin 向外扩张');
  assert.equal(pointInObb(1.12, 0, box, 0.1), false);
});

test('pointInObb：rotY=90 与 45 的旋转命中', () => {
  const box90: Obb2D = { x: 0, z: 0, halfWidth: 1, halfLen: 2, rotY: 90 };
  const p90 = localPoint(box90, 0, 1.5);
  assert.equal(pointInObb(p90.x, p90.z, box90), true);
  assert.equal(pointInObb(1.5, 0, box90), true, '90° 后局部 +Z 为世界 +X');
  assert.equal(pointInObb(0, 1.2, box90), false, '局部 X 半宽 1，偏离 1.2 不命中');

  const box45: Obb2D = { x: 2, z: -1, halfWidth: 1, halfLen: 2, rotY: 45 };
  const inZ = localPoint(box45, 0, 1.8);
  assert.equal(pointInObb(inZ.x, inZ.z, box45), true);
  const inX = localPoint(box45, 0.9, 0);
  assert.equal(pointInObb(inX.x, inX.z, box45), true);
  const outX = localPoint(box45, 1.3, 0);
  assert.equal(pointInObb(outX.x, outX.z, box45), false);
});

test('pointInObb：rotY=-30（停车位/停放车辆朝向）与 colliderCenterZ 偏移', () => {
  const box: Obb2D = { x: 0, z: 0, halfWidth: 1, halfLen: 2, rotY: -30 };
  const inZ = localPoint(box, 0, 1.9);
  assert.equal(pointInObb(inZ.x, inZ.z, box), true);
  const inX = localPoint(box, 0.95, 0);
  assert.equal(pointInObb(inX.x, inX.z, box), true);
  const outX = localPoint(box, 1.1, 0);
  assert.equal(pointInObb(outX.x, outX.z, box), false);

  // 车辆碰撞中心沿局部 +Z 偏移
  const off: Obb2D = { x: 0, z: 0, halfWidth: 0.5, halfLen: 1, rotY: 0, colliderCenterZ: 1 };
  assert.equal(pointInObb(0, 1.9, off), true, '局部 z=0.9 在 [-1,1] 内');
  assert.equal(pointInObb(0, -1, off), false, '局部 z=-2 超出 [-1,1]');
});

test('pointInObb：colliderCenterZ 边界与负 margin/缺省', () => {
  const off: Obb2D = { x: 3, z: 4, halfWidth: 0.5, halfLen: 1, rotY: 0, colliderCenterZ: 1 };
  const centerZ = 4 + 1;
  assert.equal(pointInObb(3.5, centerZ + 1, off), true, '局部 (0.5,1) 贴边命中');
  assert.equal(pointInObb(3.51, centerZ, off), false);
  assert.equal(pointInObb(3, centerZ + 1.01, off), false);
  assert.equal(pointInObb(3.6, centerZ, off, 0.1), true, 'margin 0.1 命中');
  // 旋转 90 度时的 colliderCenterZ 偏移沿世界 +X
  const off90: Obb2D = { x: 0, z: 0, halfWidth: 0.5, halfLen: 1, rotY: 90, colliderCenterZ: 2 };
  assert.equal(pointInObb(2.5, 0.2, off90), true);
  assert.equal(pointInObb(0.2, 0, off90), false);
});

// ---------------------------------------------------------------------------
// 分层红线
// ---------------------------------------------------------------------------
test('GameRules.ts 与 GameModel.ts 不 import cc（规则层纯 TS）', () => {
  const files = [
    path.join(ROOT, 'assets', 'scripts', 'game', 'GameRules.ts'),
    path.join(ROOT, 'assets', 'scripts', 'game', 'GameModel.ts'),
  ];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.equal(/from\s+['"]cc['"]/.test(src), false, `${path.basename(f)} 不应 import cc`);
    assert.equal(/require\(\s*['"]cc['"]\s*\)/.test(src), false, `${path.basename(f)} 不应 require cc`);
  }
});

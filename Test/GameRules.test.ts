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

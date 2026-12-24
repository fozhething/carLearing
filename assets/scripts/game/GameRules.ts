// 纯数学规则函数（禁止 import 'cc'）

export interface Forward2D {
  x: number;
  z: number;
}

export interface Obb2D {
  x: number;
  z: number;
  halfWidth: number;
  halfLen: number;
  rotY: number;
  colliderCenterZ?: number;
}

export interface Bounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const DEG_TO_RAD = Math.PI / 180;
const EPS = 1e-9;

/** 角度归一到 [0, 360)，避免出现 -0 */
export function normalizeDeg(deg: number): number {
  if (!isFinite(deg)) return 0;
  let d = deg % 360;
  if (d < 0) d += 360;
  if (d === 360 || d === 0) return 0;
  return d;
}

/** 车辆行驶方向（本地 +Z）：(sin rotY, cos rotY) */
export function carForward(rotY: number): Forward2D {
  const rad = rotY * DEG_TO_RAD;
  return { x: Math.sin(rad), z: Math.cos(rad) };
}

/** 车库出车方向（节点 forward，本地 -Z）：(-sin rotY, -cos rotY) */
export function garageForward(rotY: number): Forward2D {
  const rad = rotY * DEG_TO_RAD;
  return { x: -Math.sin(rad), z: -Math.cos(rad) };
}

/**
 * 射线与 2D 旋转矩形（OBB）求最近正交点距离。
 * box 中心 (x,z)，半宽 halfWidth（局部 X），半长 halfLen（局部 Z），朝向 rotY（度），
 * 碰撞中心沿局部 +Z 偏移 colliderCenterZ。
 * 起点在盒内时返回 0；无交点或盒在射线后方返回 null。
 */
export function rayVsObb(ox: number, oz: number, dx: number, dz: number, box: Obb2D): number | null {
  const rad = box.rotY * DEG_TO_RAD;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);

  // 局部 +Z 轴（车头方向）= (sin, cos)；局部 +X 轴 = (cos, -sin)
  const centerOffsetZ = box.colliderCenterZ || 0;
  const cx = box.x + sin * centerOffsetZ;
  const cz = box.z + cos * centerOffsetZ;

  const rx = ox - cx;
  const rz = oz - cz;

  // 世界向量投影到盒子局部坐标
  const lox = rx * cos - rz * sin;
  const loz = rx * sin + rz * cos;
  const ldx = dx * cos - dz * sin;
  const ldz = dx * sin + dz * cos;

  let tNear = -Infinity;
  let tFar = Infinity;

  // X 轴 slab
  if (Math.abs(ldx) < EPS) {
    if (Math.abs(lox) > box.halfWidth + EPS) return null;
  } else {
    let t1 = (-box.halfWidth - lox) / ldx;
    let t2 = (box.halfWidth - lox) / ldx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tNear) tNear = t1;
    if (t2 < tFar) tFar = t2;
    if (tNear > tFar) return null;
  }

  // Z 轴 slab
  if (Math.abs(ldz) < EPS) {
    if (Math.abs(loz) > box.halfLen + EPS) return null;
  } else {
    let t1 = (-box.halfLen - loz) / ldz;
    let t2 = (box.halfLen - loz) / ldz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tNear) tNear = t1;
    if (t2 < tFar) tFar = t2;
    if (tNear > tFar) return null;
  }

  if (tFar < 0) return null;
  if (tNear >= 0) return tNear === 0 ? 0 : tNear;
  // 起点位于盒子内部：视为最近的 0 距离
  return 0;
}

/**
 * 点是否在 2D 旋转矩形（OBB）内（margin 向外扩张）。
 * 约定与 rayVsObb 一致：局部 +Z = (sin rotY, cos rotY)，局部 +X = (cos rotY, -sin rotY)，
 * colliderCenterZ 沿局部 +Z 偏移。
 */
export function pointInObb(px: number, pz: number, box: Obb2D, margin = 0): boolean {
  const rad = box.rotY * DEG_TO_RAD;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const cz = box.colliderCenterZ || 0;
  const cx = box.x + sin * cz;
  const czW = box.z + cos * cz;
  const dx = px - cx;
  const dz = pz - czW;
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const m = margin || 0;
  return Math.abs(lx) <= box.halfWidth + m + EPS && Math.abs(lz) <= box.halfLen + m + EPS;
}

/**
 * 射线从 bounds 矩形内部出发，到离开矩形边界的正距离。
 * 起点在边界外（或不在矩形内）时返回 0；方向无效返回 0。
 */
export function rayToBounds(ox: number, oz: number, dx: number, dz: number, bounds: Bounds2D): number {
  if (ox < bounds.minX || ox > bounds.maxX || oz < bounds.minZ || oz > bounds.maxZ) return 0;
  let tx = Infinity;
  let tz = Infinity;
  if (dx > EPS) tx = (bounds.maxX - ox) / dx;
  else if (dx < -EPS) tx = (bounds.minX - ox) / dx;
  if (dz > EPS) tz = (bounds.maxZ - oz) / dz;
  else if (dz < -EPS) tz = (bounds.minZ - oz) / dz;
  const t = Math.min(tx, tz);
  if (!isFinite(t) || t <= 0) return 0;
  return t;
}

/** 原地 Fisher–Yates 洗牌 */
export function shuffleInPlace<T>(arr: T[], rng: () => number = Math.random): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    let j = Math.floor(rng() * (i + 1));
    if (j < 0) j = 0;
    if (j > i) j = i;
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// 纯数学规则函数（禁止 import 'cc'）
import { ROAD_BOUNDS } from './GameConstants';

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

// ---------------------------------------------------------------------------
// 车辆行驶路线规划（Levels 局部坐标；纯表现层规则，不参与 GameModel 阻挡判定）
// ---------------------------------------------------------------------------
export interface CarRoutePoint {
  x: number;
  z: number;
  rotY?: number;
}

/** 马路中心线（Levels 局部 z；世界 z ≈ 3.6） */
export const ROUTE_ROAD_LANE_Z = -11.4;
/** 方向与目标入口夹角 <= 45° 时走近乎直线 */
export const DIRECT_ANGLE_DEG = 45;
/** 离场终点在道路边界外的额外距离（x=±12.5，完全离开画面） */
export const EXIT_MARGIN = 2.5;
/** 路线规划使用的地图可行驶矩形（上边界取马路中心线，避免先去 -11.98 再折返） */
export const ROUTE_BOUNDS: Bounds2D = {
  minX: ROAD_BOUNDS.minX,
  maxX: ROAD_BOUNDS.maxX,
  minZ: ROUTE_ROAD_LANE_Z,
  maxZ: ROAD_BOUNDS.maxZ,
};

/** 两个 2D 向量的夹角（度，0..180）；任一向量为零向量返回 0 */
export function angleBetweenDeg(ax: number, az: number, bx: number, bz: number): number {
  const la = Math.hypot(ax, az);
  const lb = Math.hypot(bx, bz);
  if (la < EPS || lb < EPS) return 0;
  let dot = (ax * bx + az * bz) / (la * lb);
  if (dot > 1) dot = 1;
  if (dot < -1) dot = -1;
  return Math.acos(dot) / DEG_TO_RAD;
}

/**
 * 去车位路线（Levels 局部坐标）：
 * 1) 车头方向与目标车位前方入口夹角 <= 45°：近乎直线 [entry, slot]；
 * 2) 否则沿车头方向开到可行驶边界，再沿边向上到马路，沿马路横移到车位正前方 entry，最后驶入车位；
 * 相邻距离 < 0.15 的路点会自动合并，避免零长度段。
 */
export function planParkingRoute(
  car: { x: number; z: number; rotY: number },
  slot: { x: number; z: number },
  bounds: Bounds2D = ROUTE_BOUNDS,
  roadLaneZ: number = ROUTE_ROAD_LANE_Z,
  directAngleDeg: number = DIRECT_ANGLE_DEG
): CarRoutePoint[] {
  const routeBounds: Bounds2D = {
    minX: bounds.minX,
    maxX: bounds.maxX,
    minZ: roadLaneZ,
    maxZ: bounds.maxZ,
  };
  const entryX = Math.max(routeBounds.minX, Math.min(routeBounds.maxX, slot.x));
  const entry = { x: entryX, z: roadLaneZ };
  const f = carForward(car.rotY);
  const angle = angleBetweenDeg(f.x, f.z, entry.x - car.x, entry.z - car.z);

  const pts: CarRoutePoint[] = [];
  const MIN_SEG = 0.15;
  let prevX = car.x;
  let prevZ = car.z;
  const push = (x: number, z: number, rotY?: number) => {
    const d = Math.hypot(x - prevX, z - prevZ);
    if (d < MIN_SEG) return;
    const p: CarRoutePoint = { x, z };
    if (typeof rotY === 'number') p.rotY = rotY;
    pts.push(p);
    prevX = x;
    prevZ = z;
  };

  if (angle <= directAngleDeg) {
    push(entry.x, entry.z);
    push(slot.x, slot.z);
    return pts;
  }

  const t = rayToBounds(car.x, car.z, f.x, f.z, routeBounds);
  if (!(t > 0) || !isFinite(t)) {
    push(entry.x, entry.z);
    push(slot.x, slot.z);
    return pts;
  }
  const hitX = car.x + f.x * t;
  const hitZ = car.z + f.z * t;
  const edgeEps = 1e-4;
  let roadStartX = hitX;
  let roadStartZ = roadLaneZ;

  if (hitZ <= routeBounds.minZ + edgeEps) {
    // 上边（马路一侧）：已经开到马路，直接进入横向段
    push(hitX, roadLaneZ);
    roadStartX = hitX;
    roadStartZ = roadLaneZ;
  } else if (hitX <= routeBounds.minX + edgeEps) {
    // 左边：先撞边点，再沿左边向上（z 减小）到马路
    push(hitX, hitZ);
    push(routeBounds.minX, roadLaneZ);
    roadStartX = routeBounds.minX;
    roadStartZ = roadLaneZ;
  } else if (hitX >= routeBounds.maxX - edgeEps) {
    // 右边：先撞边点，再沿右边向上到马路
    push(hitX, hitZ);
    push(routeBounds.maxX, roadLaneZ);
    roadStartX = routeBounds.maxX;
    roadStartZ = roadLaneZ;
  } else if (hitZ >= routeBounds.maxZ - edgeEps) {
    // 下边：先沿下边走到左/右角（按 f.x 方向；f.x≈0 取离车更近的一侧），再沿侧边向上到马路
    let sideX: number;
    if (f.x < -1e-6) sideX = routeBounds.minX;
    else if (f.x > 1e-6) sideX = routeBounds.maxX;
    else {
      sideX =
        Math.abs(car.x - routeBounds.minX) <= Math.abs(car.x - routeBounds.maxX)
          ? routeBounds.minX
          : routeBounds.maxX;
    }
    push(hitX, hitZ);
    push(sideX, routeBounds.maxZ);
    push(sideX, roadLaneZ);
    roadStartX = sideX;
    roadStartZ = roadLaneZ;
  } else {
    // 兜底：理论上不会命中非边界点
    push(hitX, hitZ);
    push(hitX, roadLaneZ);
    roadStartX = hitX;
    roadStartZ = roadLaneZ;
  }

  // 沿马路中心线横移到目标车位正前方
  if (Math.abs(roadStartX - entry.x) > 1e-4) push(entry.x, roadLaneZ);
  void roadStartZ;
  // 驶入车位
  push(slot.x, slot.z);
  return pts;
}

/**
 * 满车离场路线（Levels 局部坐标）：车位 → 正前方马路 → 沿马路向较近一侧开出画面（±12.5）。
 * 沿马路行驶段目标朝向：向右出口 90°，向左出口 -90°。
 */
export function planExitRoute(
  slot: { x: number; z: number },
  bounds: Bounds2D = ROUTE_BOUNDS,
  margin: number = EXIT_MARGIN,
  roadLaneZ: number = ROUTE_ROAD_LANE_Z
): CarRoutePoint[] {
  const rightSide = slot.x >= 0;
  const exitX = rightSide ? bounds.maxX + margin : bounds.minX - margin;
  const exitRotY = rightSide ? 90 : -90;
  return [
    { x: slot.x, z: roadLaneZ },
    { x: exitX, z: roadLaneZ, rotY: exitRotY },
  ];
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

// CarRoute：去车位/满车离场路线规划（纯函数，Levels 局部坐标）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIRECT_ANGLE_DEG,
  EXIT_MARGIN,
  ROUTE_BOUNDS,
  ROUTE_ROAD_LANE_Z,
  angleBetweenDeg,
  planExitRoute,
  planParkingRoute,
  rayToBounds,
  carForward,
} from '../assets/scripts/game/GameRules';
import { ROAD_BOUNDS } from '../assets/scripts/game/GameConstants';

const SLOT_Z = -15.653;

function approx(a: number, b: number, eps = 1e-5, msg = '') {
  assert.ok(Math.abs(a - b) <= eps, `${msg} 期望 ${b}，实际 ${a}`);
}

function assertNoZeroSegments(pts: Array<{ x: number; z: number }>, start: { x: number; z: number }) {
  let px = start.x;
  let pz = start.z;
  for (const p of pts) {
    assert.ok(Math.hypot(p.x - px, p.z - pz) >= 0.15 - 1e-9, `路点 (${p.x},${p.z}) 与上一点过近`);
    px = p.x;
    pz = p.z;
  }
}

test('路线常量：ROAD_LANE_Z=-11.4、ROUTE_BOUNDS 上界为马路中心线、DIRECT=45°、EXIT_MARGIN=2.5', () => {
  assert.equal(ROUTE_ROAD_LANE_Z, -11.4);
  assert.equal(DIRECT_ANGLE_DEG, 45);
  assert.equal(EXIT_MARGIN, 2.5);
  assert.deepEqual(ROUTE_BOUNDS, { minX: -10, maxX: 10, minZ: -11.4, maxZ: ROAD_BOUNDS.maxZ });
});

test('angleBetweenDeg：同向 0°/反向 180°/垂直 90°/零向量安全返回 0', () => {
  approx(angleBetweenDeg(0, 1, 0, 1), 0);
  approx(angleBetweenDeg(0, 1, 0, -1), 180);
  approx(angleBetweenDeg(1, 0, 0, 1), 90);
  assert.equal(angleBetweenDeg(0, 0, 1, 1), 0);
});

test('planParkingRoute 情况 1：方向接近（≤45°）→ 近乎直线 [entry, slot]', () => {
  const slot = { x: 0, z: SLOT_Z };
  // 车在 (0,0) 朝 -z（rotY=180）正对马路入口
  const pts = planParkingRoute({ x: 0, z: 0, rotY: 180 }, slot);
  assert.deepEqual(pts, [
    { x: 0, z: ROUTE_ROAD_LANE_Z },
    { x: 0, z: SLOT_Z },
  ]);
  assert.ok(pts.length <= 3);

  // 车在车位左下方、车头朝右上（rotY=160 → f≈(0.34,-0.94)）：角度 <=45°，不绕边界
  const car = { x: -4, z: 2, rotY: 160 };
  const slot2 = { x: 0, z: SLOT_Z };
  const entry = { x: 0, z: ROUTE_ROAD_LANE_Z };
  const angle = angleBetweenDeg(
    carForward(car.rotY).x,
    carForward(car.rotY).z,
    entry.x - car.x,
    entry.z - car.z
  );
  assert.ok(angle <= DIRECT_ANGLE_DEG, `构造样例夹角应 <=45°，实际 ${angle}`);
  const pts2 = planParkingRoute(car, slot2);
  assert.deepEqual(pts2, [entry, slot2]);
});

test('planParkingRoute 情况 2：车头朝左下（f.x<0,f.z>0）→ 左边界 → (-10,马路) → (slot.x,马路) → 车位', () => {
  const slot = { x: 3, z: SLOT_Z };
  // rotY=-45 → f=(-0.707, 0.707) 左下，从 (0,0) 命中左边界 (-10,10)
  const car = { x: 0, z: 0, rotY: -45 };
  const pts = planParkingRoute(car, slot);
  assert.equal(pts.length, 4);
  approx(pts[0].x, -10);
  approx(pts[0].z, 10);
  assert.deepEqual(pts[1], { x: -10, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[2], { x: 3, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[3], { x: 3, z: SLOT_Z });
  assertNoZeroSegments(pts, car);
});

test('planParkingRoute 情况 2：车头朝右下（f.x>0,f.z>0）→ 右边界 → (10,马路) → 车位对称', () => {
  const slot = { x: -3, z: SLOT_Z };
  const car = { x: 0, z: 0, rotY: 45 };
  const pts = planParkingRoute(car, slot);
  approx(pts[0].x, 10);
  approx(pts[0].z, 10);
  assert.deepEqual(pts[1], { x: 10, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[2], { x: -3, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[3], { x: -3, z: SLOT_Z });
  assertNoZeroSegments(pts, car);
});

test('planParkingRoute 情况 2：车头朝马路但目标车位在另一侧 → 先到马路再横向再驶入', () => {
  const slot = { x: 7, z: SLOT_Z };
  const car = { x: -7, z: 0, rotY: 180 }; // 朝 -z 正对马路，但入口在 x=7
  const pts = planParkingRoute(car, slot);
  approx(pts[0].x, -7);
  approx(pts[0].z, ROUTE_ROAD_LANE_Z);
  assert.deepEqual(pts[1], { x: 7, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[2], { x: 7, z: SLOT_Z });
  assertNoZeroSegments(pts, car);
});

test('planParkingRoute 情况 2：车头朝下（f.z>0）→ 下边界 → 侧边 → 马路（x<0 选左，x>0 选右）', () => {
  const leftCar = { x: -9, z: 0, rotY: 0 }; // f=(0,1) 朝下，偏左
  const slot = { x: -5, z: SLOT_Z };
  const pts = planParkingRoute(leftCar, slot);
  // 命中下边 (-9, maxZ) → 左下角 (-10,maxZ) → 左侧上到马路 (-10,lane) → (-5,lane) → slot
  approx(pts[0].x, -9);
  approx(pts[0].z, ROUTE_BOUNDS.maxZ);
  assert.deepEqual(pts[1], { x: -10, z: ROUTE_BOUNDS.maxZ });
  assert.deepEqual(pts[2], { x: -10, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[3], { x: -5, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(pts[4], { x: -5, z: SLOT_Z });
  assertNoZeroSegments(pts, leftCar);

  const rightCar = { x: 9, z: 0, rotY: 0 };
  const slotR = { x: 5, z: SLOT_Z };
  const ptsR = planParkingRoute(rightCar, slotR);
  assert.deepEqual(ptsR[1], { x: 10, z: ROUTE_BOUNDS.maxZ });
  assert.deepEqual(ptsR[2], { x: 10, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(ptsR[3], { x: 5, z: ROUTE_ROAD_LANE_Z });
  assert.deepEqual(ptsR[4], { x: 5, z: SLOT_Z });
});

test('planParkingRoute：路点去重（entry 紧邻起点时省略）且全部中间点位于 ROUTE_BOUNDS 内', () => {
  // 车已在入口附近（z=-11.35），直行路线只应留下 slot
  const slot = { x: 0, z: SLOT_Z };
  const car = { x: 0, z: -11.35, rotY: 180 };
  const pts = planParkingRoute(car, slot);
  assert.deepEqual(pts, [{ x: 0, z: SLOT_Z }]);

  // 各种朝向：除最后 slot 终点外，其余路点都在 ROUTE_BOUNDS 内
  for (const rotY of [0, 45, 90, 135, 180, -135, -90, -45]) {
    for (const pos of [
      { x: 0, z: 0 },
      { x: -8, z: 5 },
      { x: 8, z: -5 },
    ]) {
      const route = planParkingRoute({ x: pos.x, z: pos.z, rotY }, slot);
      assert.ok(route.length >= 1);
      assertNoZeroSegments(route, pos);
      for (let i = 0; i < route.length - 1; i++) {
        const p = route[i];
        assert.ok(p.x >= ROUTE_BOUNDS.minX - 1e-6 && p.x <= ROUTE_BOUNDS.maxX + 1e-6, `x 越界 rotY=${rotY}`);
        assert.ok(p.z >= ROUTE_BOUNDS.minZ - 1e-6 && p.z <= ROUTE_BOUNDS.maxZ + 1e-6, `z 越界 rotY=${rotY}`);
      }
      const last = route[route.length - 1];
      assert.equal(last.x, slot.x);
      assert.equal(last.z, slot.z);
    }
  }
});

test('planExitRoute：车位 → (slot.x,马路) → 就近侧 ±12.5 开出画面，且终点在 ROAD_BOUNDS 外', () => {
  const right = planExitRoute({ x: 5, z: SLOT_Z });
  assert.deepEqual(right, [
    { x: 5, z: ROUTE_ROAD_LANE_Z },
    { x: 12.5, z: ROUTE_ROAD_LANE_Z, rotY: 90 },
  ]);
  assert.ok(right[1].x > ROAD_BOUNDS.maxX);
  const left = planExitRoute({ x: -5, z: SLOT_Z });
  assert.deepEqual(left, [
    { x: -5, z: ROUTE_ROAD_LANE_Z },
    { x: -12.5, z: ROUTE_ROAD_LANE_Z, rotY: -90 },
  ]);
  assert.ok(left[1].x < ROAD_BOUNDS.minX);
  // x=0 归右；x 绝对值越接近 0 也按符号取最近端
  assert.equal(planExitRoute({ x: 0, z: SLOT_Z })[1].x, 12.5);
  assert.equal(planExitRoute({ x: -0.1, z: SLOT_Z })[1].rotY, -90);
});

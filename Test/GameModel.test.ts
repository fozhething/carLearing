// GameModel：纯规则状态机（初始化 / 阻塞挪车 / 上车 / 满车离场 / 胜负 / 车库 / 道具 / 车位 / 暂停 / GM）
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameModel } from '../assets/scripts/game/GameModel';
import { EventManager } from '../assets/scripts/core/EventManager';
import { GameEvent } from '../assets/scripts/core/GameEvents';
import { CarColor, CarConfig, CarType, GarageConfig, LevelConfig } from '../assets/scripts/game/GameTypes';

const here = path.dirname(fileURLToPath(import.meta.url));
const realLevels = JSON.parse(
  readFileSync(path.resolve(here, '..', 'assets', 'resources', 'config', 'levels.json'), 'utf8')
);

function car(type: CarType, color: CarColor, x = 0, z = 0, rotY = 0): CarConfig {
  return { type, color, x, z, rotY };
}

function level(levelId: number, cars: CarConfig[], garages: GarageConfig[] = []): LevelConfig {
  return { levelId, cars, garages };
}

function makeModel(cfg: LevelConfig, rng?: () => number): GameModel {
  const m = new GameModel(rng ? { rng } : undefined);
  m.initLevel(cfg);
  return m;
}

interface Ev {
  name: string;
  payload: any;
}

function collectEvents(): Ev[] {
  const events: Ev[] = [];
  for (const k of Object.keys(GameEvent)) {
    const v = (GameEvent as any)[k];
    if (typeof v !== 'string') continue;
    EventManager.on(v, (payload: any) => events.push({ name: v, payload }));
  }
  return events;
}

function names(events: Ev[]): string[] {
  return events.map((e) => e.name);
}

function clear(events: Ev[]) {
  events.length = 0;
}

function approx(actual: number, expected: number, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} 期望 ${expected}，实际 ${actual}`);
}

beforeEach(() => {
  EventManager.clear();
});

// ===========================================================================
// 初始化
// ===========================================================================
test('未初始化时状态为 idle，各操作安全返回', () => {
  const m = new GameModel();
  assert.equal(m.levelId, 0);
  assert.equal(m.status, 'idle');
  assert.deepEqual(m.cars, []);
  assert.deepEqual(m.garages, []);
  assert.deepEqual(m.parkings, []);
  assert.deepEqual(m.roleQueue, []);
  assert.equal(m.canUseHelicopter(), false);
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'ignored' });
  assert.deepEqual(m.processBoarding(), { kind: 'none' });
  assert.equal(m.finishCarMove('c0'), false);
  assert.equal(m.finishCarExit('c0'), false);
  assert.equal(m.startHelicopter('c0'), false);
  assert.equal(m.settleWin(), null);
  assert.equal(m.settleFail('x'), false);
  assert.equal(m.revive(), false);
  assert.deepEqual(m.refreshCarColors(), []);
  assert.doesNotThrow(() => m.tick(0.016));
  m.setPaused(true);
  assert.equal(m.isPaused, true);
});

test('initLevel：真实第 1 关生成 4 车、0 车库、车位 0..3 空 / 4..7 锁、乘客队列倒序', () => {
  const events = collectEvents();
  const lv1 = realLevels.levels[0];
  const cfg: LevelConfig = {
    levelId: 1,
    cars: lv1.cars.map((c: any) => ({ type: c.type, color: c.color, x: c.x, z: c.z, rotY: c.rotY })),
    garages: [],
  };
  const m = new GameModel();
  m.initLevel(cfg);

  assert.equal(m.levelId, 1);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.equal(m.isSettled, false);
  assert.equal(m.cars.length, 4);
  assert.deepEqual(m.cars.map((c) => c.id), ['c0', 'c1', 'c2', 'c3']);
  // 车型：Sedan 4 / Sedan 4 / Bus 10 / Minivan 6
  assert.deepEqual(m.cars.map((c) => c.capacity), [4, 4, 10, 6]);
  for (const c of m.cars) {
    assert.equal(c.state, 'board');
    assert.equal(c.garageId, null);
    assert.equal(c.parkingIndex, -1);
    assert.equal(c.roleNum, 0);
  }
  assert.deepEqual(
    { type: m.cars[0].type, color: m.cars[0].color, x: m.cars[0].x, z: m.cars[0].z, rotY: m.cars[0].rotY },
    { type: 'Sedan', color: 'Blue', x: lv1.cars[0].x, z: lv1.cars[0].z, rotY: lv1.cars[0].rotY }
  );
  assert.deepEqual(m.garages, []);

  assert.equal(m.parkings.length, 8);
  for (let i = 0; i < 8; i++) {
    const p = m.parkings[i];
    assert.equal(p.index, i);
    assert.equal(p.state, i < 4 ? 'empty' : 'locked');
    assert.equal(p.carId, null);
    assert.equal(p.carPending, false);
  }
  assert.deepEqual(m.parkings.map((p) => p.unlock), ['free', 'free', 'free', 'free', 'share', 'ad', 'ad', 'vip']);

  // seatColors = Blue×4, Green×4, Yellow×10, Red×6 → roleQueue 倒序
  assert.equal(m.roleQueue.length, 24);
  assert.deepEqual(m.roleQueue.slice(0, 6), ['Red', 'Red', 'Red', 'Red', 'Red', 'Red']);
  assert.deepEqual(m.roleQueue.slice(6, 16), new Array(10).fill('Yellow'));
  assert.deepEqual(m.roleQueue.slice(16, 20), new Array(4).fill('Green'));
  assert.deepEqual(m.roleQueue.slice(20, 24), new Array(4).fill('Blue'));

  assert.deepEqual(events, [
    { name: GameEvent.LEVEL_INIT_DONE, payload: { levelId: 1, totalCars: 4, totalSeats: 24 } },
  ]);
  assert.equal(m.getCar('c0')!.id, 'c0');
  assert.equal(m.getCar('nope'), undefined);
  assert.equal(m.getParkingSlotOfCar('c0'), -1);
});

test('initLevel：带车库关生成车库车（state=garage）与完整乘客队列（自由车块倒序在前、车库块按出车顺序正序在后）', () => {
  const events = collectEvents();
  const cfg = level(
    7,
    [car('Sedan', 'Blue', 1, 2, 0), car('Minivan', 'Red', -1, -2, 90)],
    [
      { x: -5, z: 8, rotY: 45, cars: [{ type: 'Bus', color: 'Pink' }, { type: 'Sedan', color: 'Brown' }] },
      { x: 5, z: 8, rotY: -45, cars: [{ type: 'Minivan', color: 'White' }] },
    ]
  );
  const m = makeModel(cfg);

  assert.deepEqual(m.cars.map((c) => c.id), ['c0', 'c1', 'g0_0', 'g0_1', 'g1_0']);
  const g00 = m.getCar('g0_0')!;
  assert.equal(g00.state, 'garage');
  assert.equal(g00.garageId, 'g0');
  assert.equal(g00.type, 'Bus');
  assert.equal(g00.color, 'Pink');
  assert.equal(g00.capacity, 10);
  assert.equal(g00.x, -5);
  assert.equal(g00.z, 8);
  assert.equal(g00.rotY, 45);
  assert.equal(g00.parkingIndex, -1);
  const g10 = m.getCar('g1_0')!;
  assert.equal(g10.state, 'garage');
  assert.equal(g10.garageId, 'g1');
  assert.equal(g10.type, 'Minivan');
  assert.equal(g10.capacity, 6);

  assert.equal(m.garages.length, 2);
  const g0 = m.garages[0];
  assert.equal(g0.id, 'g0');
  assert.equal(g0.total, 2);
  assert.equal(g0.remaining, 2);
  assert.equal(g0.queue.length, 2);
  assert.equal(g0.busy, false);
  assert.deepEqual(g0.queue, [{ type: 'Bus', color: 'Pink' }, { type: 'Sedan', color: 'Brown' }]);
  assert.equal(m.garages[1].id, 'g1');
  assert.equal(m.garages[1].total, 1);

  // 新规则：自由车块倒序（Red×6, Blue×4）+ 车库块正序（g0_0 Pink×10, g0_1 Brown×4, g1_0 White×6）
  assert.equal(m.roleQueue.length, 30);
  assert.deepEqual(m.roleQueue.slice(0, 6), new Array(6).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(6, 10), new Array(4).fill('Blue'));
  assert.deepEqual(m.roleQueue.slice(10, 20), new Array(10).fill('Pink'));
  assert.deepEqual(m.roleQueue.slice(20, 24), new Array(4).fill('Brown'));
  assert.deepEqual(m.roleQueue.slice(24, 30), new Array(6).fill('White'));

  assert.deepEqual(events, [
    { name: GameEvent.LEVEL_INIT_DONE, payload: { levelId: 7, totalCars: 5, totalSeats: 30 } },
  ]);
});

test('初始队列剥离顺序（B1）：存在被挡自由车时，队首来自当前可挪走的车，颜色计数守恒且车库块在最后', () => {
  const cfg = level(
    81,
    [
      car('Sedan', 'Red', 10, 0, 0), // c0 可动
      car('Sedan', 'Blue', 0, 0, 0), // c1 被 c2 挡住
      car('Sedan', 'Green', 0, 3, 0), // c2 可动
    ],
    [{ x: 30, z: 30, rotY: 0, cars: [{ type: 'Sedan', color: 'White' }] }]
  );
  const m = makeModel(cfg);
  // 剥洋葱从 c0 开始找可动：c0 Red → c2 Green → c1 Blue；车库 White 正序在最后
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(4, 8), new Array(4).fill('Green'));
  assert.deepEqual(m.roleQueue.slice(8, 12), new Array(4).fill('Blue'));
  assert.deepEqual(m.roleQueue.slice(12, 16), new Array(4).fill('White'));
  assert.equal(m.roleQueue.length, 16);
  // 颜色容量守恒
  const counts: Record<string, number> = {};
  for (const c of m.roleQueue) counts[c] = (counts[c] || 0) + 1;
  assert.deepEqual(counts, { Red: 4, Green: 4, Blue: 4, White: 4 });
});

test('初始队列剥离顺序（B1）：全部自由车初始可动时保持旧倒序', () => {
  const cfg = level(82, [
    car('Sedan', 'Red', 10, 0, 0),
    car('Sedan', 'Blue', 0, 0, 0),
    car('Sedan', 'Green', -10, 0, 0),
  ]);
  const m = makeModel(cfg);
  // 旧倒序：Green×4, Blue×4, Red×4
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Green'));
  assert.deepEqual(m.roleQueue.slice(4, 8), new Array(4).fill('Blue'));
  assert.deepEqual(m.roleQueue.slice(8, 12), new Array(4).fill('Red'));
});

test('初始队列剥离顺序（B1）：互相阻挡环兜底不丢座位，车库专属关队列=车库正序块', () => {
  const ring = makeModel(
    level(83, [
      car('Sedan', 'Blue', 0, -2, 0), // c0 朝 +z 被 c1 挡
      car('Sedan', 'Red', 0, 2, 180), // c1 朝 -z 被 c0 挡
      car('Sedan', 'Green', 10, 0, 0), // c2 可动
    ])
  );
  // c2 先被剥离，剩余 c0/c1 互锁按配置倒序兜底：Green, Red, Blue
  assert.deepEqual(ring.roleQueue.slice(0, 4), new Array(4).fill('Green'));
  assert.deepEqual(ring.roleQueue.slice(4, 8), new Array(4).fill('Red'));
  assert.deepEqual(ring.roleQueue.slice(8, 12), new Array(4).fill('Blue'));
  assert.equal(ring.roleQueue.length, 12, '互锁环兜底不能丢座位');

  const garageOnly = makeModel(
    level(84, [], [{ x: 0, z: 0, rotY: 0, cars: [{ type: 'Sedan', color: 'Red' }, { type: 'Bus', color: 'Blue' }] }])
  );
  assert.deepEqual(garageOnly.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.deepEqual(garageOnly.roleQueue.slice(4, 14), new Array(10).fill('Blue'));
  assert.equal(garageOnly.roleQueue.length, 14);
});

// ===========================================================================
// 队首保护（动态队列可点性）
// ===========================================================================
// 三辆同型 Sedan 共线朝 +z：c0(z=-5) 被 c1(z=-1) 挡，c1 被 c2(z=3) 挡，c2 可动。
// 初始颜色 c0=Blue / c1=Green / c2=Red → B1 初始队列 Red(c2) → Green(c1) → Blue(c0)。
function chainModel(rngValues: number[] = []): GameModel {
  let idx = 0;
  const rng = () => (idx < rngValues.length ? rngValues[idx++] : 0);
  const m = new GameModel({ rng });
  m.initLevel(
    level(90, [
      car('Sedan', 'Blue', 0, -5, 0),
      car('Sedan', 'Green', 0, -1, 0),
      car('Sedan', 'Red', 0, 3, 0),
    ])
  );
  return m;
}

test('队首保护：队首颜色被挡 2 层以上时，把后面可直接点到的色块提到队首（颜色守恒、事件同步）', () => {
  const events = collectEvents();
  // 刷新洗牌（rng 序列 0, 0.75）→ [Blue,Green,Red] 变为 [Red,Green,Blue]：
  // 队首 Red 落在 c0（被挡 2 层）；Green 落在 c1（1 层）；Blue 落在 c2（可直接点）
  const m = chainModel([0, 0.75]);
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  const changes = m.refreshCarColors();
  assert.equal(changes.length, 2);
  assert.equal(m.getCar('c0')!.color, 'Red');
  assert.equal(m.getCar('c1')!.color, 'Green');
  assert.equal(m.getCar('c2')!.color, 'Blue');
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'), '刷新颜色不改变队列');
  clear(events);

  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'wait' });
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Blue'), 'Blue 可直接点，应提到队首');
  assert.deepEqual(m.roleQueue.slice(4, 8), new Array(4).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(8, 12), new Array(4).fill('Green'));
  assert.deepEqual(names(events), [GameEvent.ROLE_QUEUE_CHANGED]);
  assert.deepEqual(events[0].payload.queue, m.roleQueue.slice());
  const counts: Record<string, number> = {};
  for (const c of m.roleQueue) counts[c] = (counts[c] || 0) + 1;
  assert.deepEqual(counts, { Red: 4, Green: 4, Blue: 4 });
});

test('队首保护：队首颜色只需先点走 1 辆挡车（1 层）时不重排，保留原队列', () => {
  const events = collectEvents();
  // 刷新洗牌（rng 序列 0, 0）→ [Blue,Green,Red] 变为 [Green,Red,Blue]：
  // 队首 Red 落在 c1（被 c2 挡 1 层，c2 可直接点）→ 属于好点，不重排
  const m = chainModel([0, 0]);
  m.refreshCarColors();
  assert.equal(m.getCar('c1')!.color, 'Red');
  assert.equal(m.getCar('c2')!.color, 'Blue');
  assert.equal(m.handleCarTap('c1').kind, 'blocked');
  // 用独立模型确认挡车 c2 本身可直接点走
  const m2 = chainModel([0, 0]);
  m2.refreshCarColors();
  assert.equal(m2.handleCarTap('c2').kind, 'move');
  clear(events);
  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'wait' });
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.equal(events.length, 0, '不重排时不应发 ROLE_QUEUE_CHANGED');
});

test('队首保护：队首被挡深时优先把已有已停车同色车的色块提到队首并直接上客', () => {
  const events = collectEvents();
  let idx = 0;
  const vals = [0, 0.75];
  const rng = () => (idx < vals.length ? vals[idx++] : 0);
  const m = new GameModel({ rng });
  m.initLevel(
    level(91, [
      car('Sedan', 'Blue', 0, -5, 0),
      car('Sedan', 'Green', 0, -1, 0),
      car('Sedan', 'Red', 0, 3, 0),
      car('Sedan', 'Yellow', 8, 0, 0), // 远处可动，不参与链条
    ])
  );
  // B1 剥离：Red(c2) → Green(c1) → Blue(c0) → Yellow(c3)
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(12, 16), new Array(4).fill('Yellow'));

  // 先让 Yellow 车（c3）停入车位 0；刷新只打乱场上 board 车，不影响已停车车
  assert.deepEqual(m.handleCarTap('c3'), { kind: 'move', carId: 'c3', slotIndex: 0 });
  assert.equal(m.finishCarMove('c3'), true);
  m.refreshCarColors(); // c0=Red(2 层被挡) / c1=Green(1 层) / c2=Blue(可直接点)
  assert.equal(m.getCar('c0')!.color, 'Red');
  clear(events);

  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'boarded', carId: 'c3', roleNum: 1, capacity: 4, full: false });
  assert.deepEqual(names(events), [GameEvent.ROLE_QUEUE_CHANGED, GameEvent.ROLE_BOARDED]);
  assert.deepEqual(events[1].payload, {
    carId: 'c3',
    parkingIndex: 0,
    color: 'Yellow',
    roleNum: 1,
    capacity: 4,
    full: false,
  });
  assert.equal(m.roleQueue.length, 15);
  assert.deepEqual(m.roleQueue.slice(0, 3), new Array(3).fill('Yellow'));
  assert.deepEqual(m.roleQueue.slice(3, 7), new Array(4).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(7, 11), new Array(4).fill('Green'));
  assert.deepEqual(m.roleQueue.slice(11, 15), new Array(4).fill('Blue'));
});

test('队首保护：所有颜色都没有可直接推进的车（互锁环）时保持队列不变并等待', () => {
  const events = collectEvents();
  const m = makeModel(
    level(92, [
      car('Sedan', 'Blue', 0, -5, 0), // c0 朝 +z 被 c1 挡
      car('Sedan', 'Red', 0, 0, 180), // c1 朝 -z 被 c0 挡
    ])
  );
  // B1 互锁兜底倒序：Red(c1) → Blue(c0)
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  clear(events);
  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'wait' });
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(4, 8), new Array(4).fill('Blue'));
  assert.equal(events.length, 0);
});

test('重复 initLevel 完全重置状态（车辆/车位/队列/暂停/结算标记）', () => {
  const cfg = level(1, [car('Sedan', 'Green', 5, 0, 0), car('Sedan', 'Blue', -5, 0, 0)]);
  const events = collectEvents();
  const m = makeModel(cfg);
  assert.equal(m.roleQueue[0], 'Blue');

  // 挪一辆 Blue 车并上客
  assert.equal(m.handleCarTap('c1').kind, 'move');
  assert.equal(m.finishCarMove('c1'), true);
  assert.equal(m.processBoarding().kind, 'boarded');
  assert.equal(m.getCar('c1')!.roleNum, 1);
  m.setPaused(true);
  assert.equal(m.roleQueue.length, 7);
  assert.equal(m.parkings[0].state, 'inuse');

  clear(events);
  m.initLevel(cfg);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.equal(m.isSettled, false);
  for (const c of m.cars) {
    assert.equal(c.state, 'board');
    assert.equal(c.roleNum, 0);
    assert.equal(c.parkingIndex, -1);
  }
  for (let i = 0; i < 8; i++) {
    assert.equal(m.parkings[i].state, i < 4 ? 'empty' : 'locked');
    assert.equal(m.parkings[i].carId, null);
    assert.equal(m.parkings[i].carPending, false);
  }
  assert.equal(m.roleQueue.length, 8);
  assert.deepEqual(names(events), [GameEvent.LEVEL_INIT_DONE]);
});

// ===========================================================================
// 阻塞与挪车
// ===========================================================================
test('同向阻挡：前车被挡住时 blocked，状态不变，pushDistance = tCar - halfLen', () => {
  const events = collectEvents();
  // c0 在 (0,0) 朝 +Z；c1 在 (0,3) 朝 +Z（Sedan 中心偏移 0.06 → 近端面 z=1.66）
  const m = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0), car('Sedan', 'Red', 0, 3, 0)]));
  clear(events);

  const r = m.handleCarTap('c0');
  assert.equal(r.kind, 'blocked');
  if (r.kind === 'blocked') {
    assert.equal(r.carId, 'c0');
    assert.equal(r.hitCarId, 'c1');
    approx(r.pushDistance, 0.26, 1e-6);
  }
  // 状态不变（即使有空车位）
  assert.equal(m.getCar('c0')!.state, 'board');
  assert.equal(m.getCar('c0')!.parkingIndex, -1);
  assert.equal(m.parkings[0].state, 'empty');
  assert.equal(m.parkings[0].carId, null);
  // 事件
  assert.deepEqual(names(events), [GameEvent.CAR_MOVE_BLOCKED]);
  assert.equal(events[0].payload.carId, 'c0');
  assert.equal(events[0].payload.hitCarId, 'c1');
  approx(events[0].payload.pushDistance, 0.26, 1e-6);
});

test('不同车型半长与中心偏移参与阻挡（Bus 更长，pushDistance 更大）', () => {
  const m = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0), car('Bus', 'Yellow', 0, 4, 0)]));
  // Bus 中心 z = 4 - 0.05 = 3.95，近端面 3.95 - 2.0 = 1.95 → push = 1.95 - 1.4 = 0.55
  const r = m.handleCarTap('c0');
  assert.equal(r.kind, 'blocked');
  if (r.kind === 'blocked') {
    assert.equal(r.hitCarId, 'c1');
    approx(r.pushDistance, 0.55, 1e-6);
  }
});

test('不同宽度判定：横向偏移超出半宽不阻挡，刚好在宽度内则阻挡', () => {
  // 偏移 0.8 > halfWidth 0.6 → 不阻挡
  const m1 = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0), car('Sedan', 'Red', 0.8, 3, 0)]));
  const r1 = m1.handleCarTap('c0');
  assert.equal(r1.kind, 'move');

  // 偏移 0.5 < halfWidth 0.6 → 阻挡
  const m2 = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0), car('Sedan', 'Red', 0.5, 3, 0)]));
  const r2 = m2.handleCarTap('c0');
  assert.equal(r2.kind, 'blocked');
  if (r2.kind === 'blocked') approx(r2.pushDistance, 0.26, 1e-6);
});

test('旋转 45° 的阻挡判定（同向共线被挡；横向错开则畅通）', () => {
  // c0 在原点 rotY=45 → dir=(√2/2, √2/2)；c1 Bus 在 (3,3) rotY=45 位于射线上
  const m = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 45), car('Bus', 'Yellow', 3, 3, 45)]));
  const r = m.handleCarTap('c0');
  assert.equal(r.kind, 'blocked');
  if (r.kind === 'blocked') {
    assert.equal(r.hitCarId, 'c1');
    approx(r.pushDistance, 0.7926, 1e-3);
  }

  // c1 放在 (3,0) 不在 45° 射线上 → 畅通
  const m2 = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 45), car('Bus', 'Yellow', 3, 0, 45)]));
  const r2 = m2.handleCarTap('c0');
  assert.equal(r2.kind, 'move');
});

test('畅通车挪到最小索引空车位：车位预留 → finishCarMove 后 parked 且幂等', () => {
  const events = collectEvents();
  const m = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0)]));
  clear(events);

  const r = m.handleCarTap('c0');
  assert.deepEqual(r, { kind: 'move', carId: 'c0', slotIndex: 0 });
  const c0 = m.getCar('c0')!;
  assert.equal(c0.state, 'moving');
  assert.equal(c0.parkingIndex, 0);
  assert.equal(m.getParkingSlotOfCar('c0'), 0);
  assert.deepEqual(m.parkings[0], { index: 0, unlock: 'free', state: 'inuse', carId: 'c0', carPending: true });
  assert.deepEqual(events, [{ name: GameEvent.CAR_MOVE_START, payload: { carId: 'c0', slotIndex: 0 } }]);

  // 重复点击正在移动的车 → ignored
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'ignored' });

  clear(events);
  assert.equal(m.finishCarMove('c0'), true);
  assert.equal(c0.state, 'parked');
  assert.equal(m.parkings[0].carPending, false);
  assert.equal(m.parkings[0].state, 'inuse');
  assert.deepEqual(events, [{ name: GameEvent.CAR_PARKED, payload: { carId: 'c0', slotIndex: 0 } }]);

  // 幂等 / 过期 / 未知车
  assert.equal(m.finishCarMove('c0'), false);
  assert.equal(m.finishCarMove('c1'), false);
  assert.equal(m.finishCarMove('unknown'), false);
});

test('finishCarMove 对未移动的车（board/parked）返回 false', () => {
  const m = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0)]));
  assert.equal(m.finishCarMove('c0'), false);
  m.handleCarTap('c0');
  m.finishCarMove('c0');
  assert.equal(m.finishCarMove('c0'), false);
});

test('无空位时返回 no-parking（4..7 锁定不参与分配），车状态不变', () => {
  const events = collectEvents();
  const m = makeModel(
    level(1, [
      car('Sedan', 'Blue', 0, 0, 0),
      car('Sedan', 'Blue', -5, 0, 0),
      car('Sedan', 'Blue', 5, 0, 0),
      car('Sedan', 'Blue', 0, -5, 180),
      car('Sedan', 'Blue', -5, -5, 180),
    ])
  );
  clear(events);
  for (let i = 0; i < 4; i++) {
    const r = m.handleCarTap(`c${i}`);
    assert.deepEqual(r, { kind: 'move', carId: `c${i}`, slotIndex: i });
  }
  for (let i = 4; i < 8; i++) {
    assert.equal(m.parkings[i].state, 'locked', `车位 ${i} 应保持锁定`);
  }
  clear(events);
  const r5 = m.handleCarTap('c4');
  assert.deepEqual(r5, { kind: 'no-parking', carId: 'c4' });
  assert.equal(m.getCar('c4')!.state, 'board');
  assert.equal(m.getCar('c4')!.parkingIndex, -1);
  assert.deepEqual(events, []);
  // 所有车位都占用（parked）后仍返回 no-parking
  for (let i = 0; i < 4; i++) assert.equal(m.finishCarMove(`c${i}`), true);
  assert.deepEqual(m.handleCarTap('c4'), { kind: 'no-parking', carId: 'c4' });
});

test('被挡优先于无车位：车位已满时被挡车仍返回 blocked', () => {
  const m = makeModel(
    level(1, [
      car('Sedan', 'Blue', 5, 0, 0),
      car('Sedan', 'Blue', -5, 0, 0),
      car('Sedan', 'Blue', 5, -5, 180),
      car('Sedan', 'Blue', -5, -5, 180),
      car('Sedan', 'Blue', 0, 0, 0),
      car('Sedan', 'Red', 0, 3, 0),
    ])
  );
  for (let i = 0; i < 4; i++) {
    assert.equal(m.handleCarTap(`c${i}`).kind, 'move');
    m.finishCarMove(`c${i}`);
  }
  const blocked = m.handleCarTap('c4');
  assert.equal(blocked.kind, 'blocked');
  if (blocked.kind === 'blocked') {
    assert.equal(blocked.hitCarId, 'c5');
    approx(blocked.pushDistance, 0.26, 1e-6);
  }
  assert.deepEqual(m.handleCarTap('c5'), { kind: 'no-parking', carId: 'c5' });
});

// ===========================================================================
// 上车 / 满车离场
// ===========================================================================
test('上车：同色乘客自动上车，队首 shift，未满不释放车位', () => {
  const events = collectEvents();
  const m = makeModel(level(1, [car('Sedan', 'Blue', 5, 0, 0)]));
  assert.equal(m.handleCarTap('c0').kind, 'move');
  assert.equal(m.finishCarMove('c0'), true);
  clear(events);

  const r1 = m.processBoarding();
  assert.deepEqual(r1, { kind: 'boarded', carId: 'c0', roleNum: 1, capacity: 4, full: false });
  assert.equal(m.getCar('c0')!.roleNum, 1);
  assert.equal(m.getCar('c0')!.state, 'parked');
  assert.equal(m.roleQueue.length, 3);
  assert.equal(m.parkings[0].state, 'inuse');
  assert.equal(m.parkings[0].carId, 'c0');
  assert.deepEqual(events, [
    {
      name: GameEvent.ROLE_BOARDED,
      payload: { carId: 'c0', parkingIndex: 0, color: 'Blue', roleNum: 1, capacity: 4, full: false },
    },
  ]);

  clear(events);
  const r2 = m.processBoarding();
  assert.deepEqual(r2, { kind: 'boarded', carId: 'c0', roleNum: 2, capacity: 4, full: false });
  const r3 = m.processBoarding();
  assert.deepEqual(r3, { kind: 'boarded', carId: 'c0', roleNum: 3, capacity: 4, full: false });
  // 未满不释放车位、不发 PARKING_FREED / CAR_FULL
  assert.deepEqual(names(events), [GameEvent.ROLE_BOARDED, GameEvent.ROLE_BOARDED]);
  assert.equal(m.parkings[0].state, 'inuse');
});

test('上车优先级：优先已载客未满的同色车（即使它的车位索引更大）', () => {
  // 队列倒序：Yellow×4（C）→ Blue×8（B、A）
  const m = makeModel(
    level(1, [
      car('Sedan', 'Blue', 0, -5, 180), // A（c0）
      car('Sedan', 'Blue', -5, 0, 0), // B（c1）
      car('Sedan', 'Yellow', 5, 0, 0), // C（c2）
    ])
  );
  // C → 车位 0，B → 车位 1
  assert.deepEqual(m.handleCarTap('c2'), { kind: 'move', carId: 'c2', slotIndex: 0 });
  assert.equal(m.finishCarMove('c2'), true);
  assert.deepEqual(m.handleCarTap('c1'), { kind: 'move', carId: 'c1', slotIndex: 1 });
  assert.equal(m.finishCarMove('c1'), true);

  // 4 个 Yellow 乘客上满 C 并离场，释放车位 0
  for (let i = 0; i < 4; i++) {
    const r = m.processBoarding();
    assert.equal(r.kind, 'boarded');
    if (r.kind === 'boarded') assert.equal(r.carId, 'c2');
  }
  assert.equal(m.getCar('c2')!.state, 'exiting');
  assert.equal(m.parkings[0].state, 'empty');
  assert.equal(m.finishCarExit('c2'), true);
  assert.equal(m.getCar('c2')!.state, 'gone');

  // 下一个 Blue 乘客：只有 B（车位 1）可上 → B roleNum=1（部分载客）
  const b1 = m.processBoarding();
  assert.deepEqual(b1, { kind: 'boarded', carId: 'c1', roleNum: 1, capacity: 4, full: false });

  // A 停入空出来的车位 0（索引更小，但未载客）
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'move', carId: 'c0', slotIndex: 0 });
  assert.equal(m.finishCarMove('c0'), true);
  assert.equal(m.getCar('c0')!.parkingIndex, 0);
  assert.equal(m.getCar('c0')!.roleNum, 0);
  assert.equal(m.getCar('c1')!.roleNum, 1);

  // 下一个 Blue 乘客应优先上部分载客的 B（车位 1），而不是车位更小的 A（车位 0）
  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'boarded', carId: 'c1', roleNum: 2, capacity: 4, full: false });
  assert.equal(m.getCar('c0')!.roleNum, 0);
});

test('同色两辆都空时取最小停车位', () => {
  const m = makeModel(level(1, [car('Sedan', 'Blue', 5, 0, 0), car('Sedan', 'Blue', -5, 0, 0)]));
  m.handleCarTap('c0'); // c0 → 车位 0
  m.finishCarMove('c0');
  m.handleCarTap('c1'); // c1 → 车位 1
  m.finishCarMove('c1');
  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'boarded', carId: 'c0', roleNum: 1, capacity: 4, full: false });
  assert.equal(m.getCar('c1')!.roleNum, 0);
});

test('不同色不上车：队首颜色无匹配但还有空车位 → wait，队列不变', () => {
  const events = collectEvents();
  // 配置顺序 [Red, Blue] → 倒序队列 Blue×4 在前
  const m = makeModel(level(1, [car('Sedan', 'Red', 5, 0, 0), car('Sedan', 'Blue', -5, 0, 0)]));
  m.handleCarTap('c0'); // 只停 Red 车
  m.finishCarMove('c0');
  clear(events);

  assert.equal(m.roleQueue[0], 'Blue');
  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'wait' });
  assert.equal(m.roleQueue.length, 8);
  assert.equal(m.getCar('c0')!.roleNum, 0);
  assert.deepEqual(events, []);
  // Blue 车停在场上（board）但未停车，不参与上车
  assert.equal(m.getCar('c1')!.state, 'board');
});

test('坐满：车变 exiting、普通车位释放为 empty、事件顺序正确；finishCarExit 后触发通关', () => {
  const events = collectEvents();
  const m = makeModel(level(3, [car('Sedan', 'Blue', 0, 0, 0)]));
  m.handleCarTap('c0');
  m.finishCarMove('c0');
  clear(events);

  let last: any = null;
  for (let i = 0; i < 4; i++) {
    last = m.processBoarding();
  }
  assert.deepEqual(last, { kind: 'boarded', carId: 'c0', roleNum: 4, capacity: 4, full: true });
  const c0 = m.getCar('c0')!;
  assert.equal(c0.state, 'exiting');
  assert.equal(c0.roleNum, 4);
  assert.equal(m.getParkingSlotOfCar('c0'), -1);
  assert.deepEqual(m.parkings[0], { index: 0, unlock: 'free', state: 'empty', carId: null, carPending: false });
  assert.equal(m.roleQueue.length, 0);
  // 第 4 个 ROLE_BOARDED(full) 后依次是 PARKING_FREED、CAR_FULL
  assert.deepEqual(names(events), [
    GameEvent.ROLE_BOARDED,
    GameEvent.ROLE_BOARDED,
    GameEvent.ROLE_BOARDED,
    GameEvent.ROLE_BOARDED,
    GameEvent.PARKING_FREED,
    GameEvent.CAR_FULL,
  ]);
  assert.deepEqual(events[3].payload, {
    carId: 'c0',
    parkingIndex: 0,
    color: 'Blue',
    roleNum: 4,
    capacity: 4,
    full: true,
  });
  assert.deepEqual(events[4].payload, { index: 0, state: 'empty', vip: false });
  assert.deepEqual(events[5].payload, { carId: 'c0', parkingIndex: 0 });

  // 尚未离场：还在 playing；队列空 → none
  assert.equal(m.status, 'playing');
  assert.equal(m.isSettled, false);
  assert.deepEqual(m.processBoarding(), { kind: 'none' });

  clear(events);
  assert.equal(m.finishCarExit('c0'), true);
  assert.equal(c0.state, 'gone');
  assert.deepEqual(names(events), [GameEvent.CAR_EXITED, GameEvent.LEVEL_WIN]);
  assert.deepEqual(events[0].payload, { carId: 'c0' });
  assert.deepEqual(events[1].payload, { levelId: 3 });
  assert.equal(m.status, 'win');
  assert.equal(m.isSettled, true);
  // 幂等
  assert.equal(m.finishCarExit('c0'), false);
  assert.equal(m.finishCarExit('unknown'), false);
  assert.equal(m.settleWin(), null);
  // 结算后所有操作被阻断
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'ignored' });
  assert.deepEqual(m.processBoarding(), { kind: 'none' });
});

test('失败：队首无同色可上且无空车位 → fail + LEVEL_FAIL（幂等）；fail 后操作被阻断', () => {
  const events = collectEvents();
  // 4 Blue（填满 0..3 号位）+ 1 Red（board 未停）；队列倒序 = Red×4, Blue×16
  const m = makeModel(
    level(5, [
      car('Sedan', 'Blue', 5, 0, 0),
      car('Sedan', 'Blue', -5, 0, 0),
      car('Sedan', 'Blue', 5, -5, 180),
      car('Sedan', 'Blue', -5, -5, 180),
      car('Sedan', 'Red', 0, -8, 180),
    ])
  );
  for (let i = 0; i < 4; i++) {
    assert.equal(m.handleCarTap(`c${i}`).kind, 'move');
    m.finishCarMove(`c${i}`);
  }
  clear(events);
  assert.equal(m.roleQueue[0], 'Red');

  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'fail', reason: 'no-car-no-slot' });
  assert.equal(m.status, 'fail');
  assert.equal(m.isSettled, false);
  assert.equal(m.roleQueue.length, 20);
  assert.deepEqual(names(events), [GameEvent.LEVEL_FAIL]);
  assert.deepEqual(events[0].payload, { levelId: 5, reason: 'no-car-no-slot' });

  // 幂等 / 失败后不再推进
  clear(events);
  assert.equal(m.settleFail('again'), false);
  assert.deepEqual(m.handleCarTap('c4'), { kind: 'ignored' });
  assert.deepEqual(m.processBoarding(), { kind: 'none' });
  assert.equal(m.startHelicopter('c4'), false);
  m.tick(0.016);
  assert.deepEqual(events, []);
});

test('复活：fail → playing，队列按车位 7→0 需求前置且总颜色数不变，事件顺序 ROLE_QUEUE_CHANGED → LEVEL_REVIVE', () => {
  const events = collectEvents();
  const m = makeModel(
    level(5, [
      car('Sedan', 'Blue', 5, 0, 0),
      car('Sedan', 'Blue', -5, 0, 0),
      car('Sedan', 'Blue', 5, -5, 180),
      car('Sedan', 'Blue', -5, -5, 180),
      car('Sedan', 'Red', 0, -8, 180),
    ])
  );
  for (let i = 0; i < 4; i++) {
    m.handleCarTap(`c${i}`);
    m.finishCarMove(`c${i}`);
  }
  assert.equal(m.processBoarding().kind, 'fail');
  // 此时队列 = Red×4 + Blue×16
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.equal(m.roleQueue.length, 20);

  m.setPaused(true);
  clear(events);
  assert.equal(m.revive(), true);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.deepEqual(names(events), [GameEvent.ROLE_QUEUE_CHANGED, GameEvent.LEVEL_REVIVE]);
  assert.deepEqual(events[1].payload, { levelId: 5 });
  // 4 辆已停车 Blue 车各需 4 个 → 队列前置 Blue×16，剩余 Red×4
  assert.equal(m.roleQueue.length, 20);
  assert.deepEqual(m.roleQueue.slice(0, 16), new Array(16).fill('Blue'));
  assert.deepEqual(m.roleQueue.slice(16), new Array(4).fill('Red'));
  assert.deepEqual(events[0].payload.queue, m.roleQueue.slice());

  // 非 fail 状态复活返回 false
  assert.equal(m.revive(), false);
});

test('复活后继续玩：Blue 全部满载离场 → 停 Red → 上满离场通关', () => {
  const events = collectEvents();
  const m = makeModel(
    level(5, [
      car('Sedan', 'Blue', 5, 0, 0),
      car('Sedan', 'Blue', -5, 0, 0),
      car('Sedan', 'Blue', 5, -5, 180),
      car('Sedan', 'Blue', -5, -5, 180),
      car('Sedan', 'Red', 0, -8, 180),
    ])
  );
  for (let i = 0; i < 4; i++) {
    m.handleCarTap(`c${i}`);
    m.finishCarMove(`c${i}`);
  }
  assert.equal(m.processBoarding().kind, 'fail');
  m.revive();
  // 队列现在 Blue×16 + Red×4
  for (let i = 0; i < 16; i++) {
    const r = m.processBoarding();
    assert.equal(r.kind, 'boarded');
  }
  assert.equal(m.roleQueue.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(m.getCar(`c${i}`)!.state, 'exiting');
  }
  clear(events);
  for (let i = 0; i < 4; i++) {
    assert.equal(m.finishCarExit(`c${i}`), true);
  }
  // Red 车还没走 → 尚未结算
  assert.equal(m.status, 'playing');
  assert.deepEqual(names(events).filter((n) => n === GameEvent.LEVEL_WIN), []);
  assert.equal(m.getCar('c4')!.state, 'board');

  // 停 Red 车，上满 4 人离场 → 通关
  assert.deepEqual(m.handleCarTap('c4'), { kind: 'move', carId: 'c4', slotIndex: 0 });
  assert.equal(m.finishCarMove('c4'), true);
  for (let i = 0; i < 4; i++) {
    const r = m.processBoarding();
    assert.equal(r.kind, 'boarded');
    if (r.kind === 'boarded') assert.equal(r.full, i === 3);
  }
  assert.equal(m.getCar('c4')!.state, 'exiting');
  assert.equal(m.finishCarExit('c4'), true);
  assert.equal(m.status, 'win');
  assert.equal(m.isSettled, true);
  assert.ok(names(events).indexOf(GameEvent.LEVEL_WIN) >= 0);
});

test('还有车未离场时不触发通关；全部离场且队列空才 win', () => {
  const events = collectEvents();
  // 配置顺序 [Red, Blue] → 队列倒序 Blue×4 在前
  const m = makeModel(level(2, [car('Sedan', 'Red', 5, 0, 0), car('Sedan', 'Blue', -5, 0, 0)]));
  // 停 Blue（c1）到车位 0
  assert.deepEqual(m.handleCarTap('c1'), { kind: 'move', carId: 'c1', slotIndex: 0 });
  m.finishCarMove('c1');
  for (let i = 0; i < 4; i++) m.processBoarding();
  clear(events);
  assert.equal(m.finishCarExit('c1'), true);
  assert.equal(m.getCar('c1')!.state, 'gone');
  assert.equal(m.status, 'playing');
  assert.equal(m.isSettled, false);
  assert.deepEqual(names(events), [GameEvent.CAR_EXITED]);

  // 停 Red（c0，前车离场后车位 0 已空出）→ 上满离场 → 通关
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'move', carId: 'c0', slotIndex: 0 });
  m.finishCarMove('c0');
  for (let i = 0; i < 4; i++) m.processBoarding();
  assert.equal(m.finishCarExit('c0'), true);
  assert.equal(m.status, 'win');
  assert.equal(m.isSettled, true);
});

test('settleWin 唯一结算入口：非 win 状态返回 null，只结算一次', () => {
  const events = collectEvents();
  const m = makeModel(level(1, [car('Sedan', 'Blue', 0, 0, 0)]));
  clear(events);
  assert.equal(m.settleWin(), null);
  assert.equal(m.isSettled, false);
  assert.deepEqual(events, []);

  m.forceComplete();
  assert.equal(m.status, 'win');
  assert.equal(m.isSettled, false);
  assert.deepEqual(events, [], 'forceComplete 不发 LEVEL_WIN');

  const res = m.settleWin();
  assert.deepEqual(res, { levelId: 1 });
  assert.equal(m.isSettled, true);
  assert.deepEqual(names(events), [GameEvent.LEVEL_WIN]);
  assert.deepEqual(events[0].payload, { levelId: 1 });
  assert.equal(m.settleWin(), null);
  assert.equal(events.length, 1);
});

test('settleFail 仅 playing 状态有效，emit {levelId, reason}', () => {
  const events = collectEvents();
  const m = makeModel(level(4, [car('Sedan', 'Blue', 0, 0, 0)]));
  clear(events);
  assert.equal(m.settleFail('manual'), true);
  assert.equal(m.status, 'fail');
  assert.deepEqual(events, [{ name: GameEvent.LEVEL_FAIL, payload: { levelId: 4, reason: 'manual' } }]);
  assert.equal(m.settleFail('again'), false);
  assert.equal(events.length, 1);
});

test('forceComplete：所有车 gone、队列清空、车位清空（VIP 回 locked）、status=win 但不置 isSettled', () => {
  const events = collectEvents();
  const m = makeModel(level(6, [car('Sedan', 'Blue', 5, 0, 0), car('Sedan', 'Red', -5, 0, 0)]));
  // c0 → 普通车位 0；c1 → 直升机投到 VIP 7
  m.handleCarTap('c0');
  m.finishCarMove('c0');
  assert.equal(m.startHelicopter('c1'), true);
  assert.equal(m.finishCarMove('c1'), true);
  assert.equal(m.parkings[0].state, 'inuse');
  assert.equal(m.parkings[7].state, 'inuse');
  clear(events);

  m.forceComplete();
  for (const c of m.cars) {
    assert.equal(c.state, 'gone');
    assert.equal(c.parkingIndex, -1);
  }
  assert.equal(m.roleQueue.length, 0);
  assert.equal(m.parkings[0].state, 'empty');
  assert.equal(m.parkings[0].carId, null);
  assert.equal(m.parkings[7].state, 'locked');
  assert.equal(m.parkings[7].carId, null);
  assert.equal(m.status, 'win');
  assert.equal(m.isSettled, false);
  assert.deepEqual(events, []);

  assert.deepEqual(m.settleWin(), { levelId: 6 });
  assert.equal(m.isSettled, true);
  assert.deepEqual(names(events), [GameEvent.LEVEL_WIN]);
});

// ===========================================================================
// 车库
// ===========================================================================
test('车库：tick 无阻挡出第一辆（位置/朝向/remaining/busy），前车停在出车点会挡住下一辆，挪走后继续出车', () => {
  const events = collectEvents();
  const m = makeModel(
    level(8, [car('Sedan', 'Blue', 6, 0, 0)], [
      { x: 0, z: 10, rotY: 0, cars: [{ type: 'Sedan', color: 'White' }, { type: 'Bus', color: 'Pink' }] },
    ])
  );
  const g = m.garages[0];
  assert.equal(m.getCar('g0_0')!.state, 'garage');
  clear(events);

  // 第一次 tick：出 g0_0
  m.tick(1 / 60);
  assert.equal(g.busy, true);
  assert.equal(g.remaining, 1);
  assert.equal(g.queue.length, 1);
  const c0 = m.getCar('g0_0')!;
  assert.equal(c0.state, 'dispensing');
  assert.equal(c0.x, 0);
  assert.equal(c0.z, 3); // 10 + (0,-1)*7
  assert.equal(c0.rotY, 180);
  assert.equal(c0.parkingIndex, -1);
  assert.equal(c0.color, 'White');
  assert.equal(c0.capacity, 4);
  assert.deepEqual(events, [
    {
      name: GameEvent.GARAGE_DISPENSED,
      payload: { garageId: 'g0', carId: 'g0_0', car: { type: 'Sedan', color: 'White' }, remaining: 1 },
    },
  ]);

  // busy 期间重复 tick 不再出车
  clear(events);
  m.tick(1 / 60);
  m.tick(1 / 60);
  assert.equal(g.busy, true);
  assert.equal(g.remaining, 1);
  assert.deepEqual(events, []);

  // finishDispense：state=board、busy=false，未出完不发 GARAGE_EMPTY
  assert.equal(m.finishDispense('g0_0'), true);
  assert.equal(c0.state, 'board');
  assert.equal(g.busy, false);
  assert.deepEqual(events, []);
  assert.equal(m.finishDispense('g0_0'), false);

  // 防叠车（阶段 0）：g0_0 已出库停在出车点 (0,3)，会挡住下一辆 g0_1
  m.tick(1 / 60);
  assert.equal(g.busy, false, '前车停在出车点，车库不应继续出第二辆');
  assert.equal(g.remaining, 1);
  assert.equal(g.queue.length, 1);
  assert.equal(m.getCar('g0_1')!.state, 'garage');
  assert.deepEqual(events, []);

  // 把前车 g0_0 停入车位挪走出车点后，下一辆 g0_1 才出库
  assert.deepEqual(m.handleCarTap('g0_0'), { kind: 'move', carId: 'g0_0', slotIndex: 0 });
  assert.equal(m.finishCarMove('g0_0'), true);
  clear(events);
  m.tick(1 / 60);
  assert.equal(g.busy, true);
  assert.equal(g.remaining, 0);
  const c1 = m.getCar('g0_1')!;
  assert.equal(c1.state, 'dispensing');
  assert.equal(c1.x, 0);
  assert.equal(c1.z, 3);
  assert.equal(c1.rotY, 180);
  assert.equal(c1.type, 'Bus');
  assert.equal(c1.capacity, 10);
  assert.deepEqual(events, [
    {
      name: GameEvent.GARAGE_DISPENSED,
      payload: { garageId: 'g0', carId: 'g0_1', car: { type: 'Bus', color: 'Pink' }, remaining: 0 },
    },
  ]);
  // busy 阻止继续出车
  clear(events);
  m.tick(1 / 60);
  assert.deepEqual(events, []);

  assert.equal(m.finishDispense('g0_1'), true);
  assert.equal(c1.state, 'board');
  assert.equal(g.busy, false);
  assert.deepEqual(events, [
    { name: GameEvent.GARAGE_EMPTY, payload: { garageId: 'g0' } },
  ]);
  assert.equal(m.finishDispense('g0_1'), false);

  // 出完后 tick 不再产生事件
  clear(events);
  m.tick(1 / 60);
  assert.deepEqual(events, []);
});

test('车库防叠车（阶段 0）：同车库 2 车无外部阻挡时不会叠点；前车挪走才出后车且两车不互相 blocked', () => {
  const m = makeModel(
    level(80, [car('Sedan', 'Blue', 8, 8, 0)], [
      { x: 0, z: 0, rotY: 0, cars: [{ type: 'Sedan', color: 'Blue' }, { type: 'Sedan', color: 'Green' }] },
    ])
  );
  m.tick(1 / 60);
  const a = m.getCar('g0_0')!;
  const b = m.getCar('g0_1')!;
  assert.equal(a.state, 'dispensing');
  m.finishDispense('g0_0');
  assert.equal(a.state, 'board');
  assert.equal(b.state, 'garage');
  // 前车不挪走 → 后车永不出库
  m.tick(1 / 60);
  m.tick(1 / 60);
  assert.equal(b.state, 'garage');
  assert.equal(m.garages[0].busy, false);
  assert.equal(m.garages[0].remaining, 1);
  // 点前车应能正常移动（不再被同位车 blocked）
  const tapA = m.handleCarTap('g0_0');
  assert.equal(tapA.kind, 'move');
  assert.equal(m.finishCarMove('g0_0'), true);
  m.tick(1 / 60);
  assert.equal(b.state, 'dispensing');
  m.finishDispense('g0_1');
  assert.equal(b.state, 'board');
  // a 已 parked（不再算障碍）；b 能正常移动，互不阻挡
  assert.equal(a.state, 'parked');
  assert.equal(m.handleCarTap('g0_0').kind, 'ignored');
  const tapB = m.handleCarTap('g0_1');
  assert.equal(tapB.kind, 'move');
});

test('车库：前方有 board 车阻挡时不出车，车挪到车位后恢复出车', () => {
  const events = collectEvents();
  const m = makeModel(
    level(9, [car('Sedan', 'Blue', 0, 6, 180)], [
      { x: 0, z: 10, rotY: 0, cars: [{ type: 'Sedan', color: 'White' }] },
    ])
  );
  clear(events);
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, false);
  assert.equal(m.garages[0].remaining, 1);
  assert.equal(m.garages[0].queue.length, 1);
  assert.equal(m.getCar('g0_0')!.state, 'garage');
  assert.deepEqual(events, []);

  // 挡路的车朝 -Z 离开，停入车位 0（parked 后不再算障碍）
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'move', carId: 'c0', slotIndex: 0 });
  assert.equal(m.finishCarMove('c0'), true);
  clear(events);
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, true);
  assert.equal(m.getCar('g0_0')!.state, 'dispensing');
  assert.deepEqual(names(events), [GameEvent.GARAGE_DISPENSED]);
});

test('车库：障碍距离 > 100 视为道路通畅', () => {
  const events = collectEvents();
  // 车库 (0,200) 朝 -Z；board 车在 (0,50)，距离约 148.54 > 100
  const m = makeModel(
    level(10, [car('Sedan', 'Blue', 0, 50, 0)], [
      { x: 0, z: 200, rotY: 0, cars: [{ type: 'Sedan', color: 'White' }] },
    ])
  );
  clear(events);
  m.tick(1 / 60);
  assert.equal(m.getCar('g0_0')!.state, 'dispensing');
  assert.equal(m.garages[0].busy, true);
  assert.equal(events.length, 1);
});

test('车库：别的车库的车会阻挡；挪走后恢复（本车库已出库车也会挡住自己的下一辆）', () => {
  const events = collectEvents();
  const m = makeModel(
    level(11, [car('Sedan', 'Blue', 8, -5, 180)], [
      { x: 0, z: 10, rotY: 0, cars: [{ type: 'Sedan', color: 'White' }, { type: 'Bus', color: 'Pink' }] },
      { x: 0, z: 6, rotY: 0, cars: [{ type: 'Minivan', color: 'Yellow' }] },
    ])
  );
  clear(events);

  // g0 被 g1 车库里的车挡住；g1 自己的车不算障碍 → 只有 g1 出车
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, false);
  assert.equal(m.garages[0].remaining, 2);
  assert.equal(m.garages[1].busy, true);
  assert.equal(m.getCar('g1_0')!.state, 'dispensing');
  assert.equal(m.getCar('g1_0')!.z, -1); // 6 - 7
  assert.equal(m.getCar('g1_0')!.rotY, 180);
  assert.deepEqual(names(events), [GameEvent.GARAGE_DISPENSED]);
  assert.equal(events[0].payload.garageId, 'g1');
  assert.equal(events[0].payload.carId, 'g1_0');

  // g1 车出库（board）仍挡着 g0
  assert.equal(m.finishDispense('g1_0'), true);
  clear(events);
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, false);
  assert.deepEqual(events, []);

  // g1_0 挪走停入车位后，g0 不再被挡
  assert.deepEqual(m.handleCarTap('g1_0'), { kind: 'move', carId: 'g1_0', slotIndex: 0 });
  assert.equal(m.finishCarMove('g1_0'), true);
  clear(events);
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, true);
  assert.equal(m.getCar('g0_0')!.state, 'dispensing');
  assert.equal(m.getCar('g0_0')!.z, 3);
  assert.deepEqual(names(events), [GameEvent.GARAGE_DISPENSED]);
  assert.equal(events[0].payload.garageId, 'g0');
});

test('车库：不同朝向出车位置与朝向正确（rotY=90 / rotY=-45）', () => {
  // rotY=90 → gDir=(-1,0) → 终点 (x-7, z)，rotY=270
  const m1 = makeModel(
    level(12, [car('Sedan', 'Blue', 8, -8, 180)], [
      { x: 0, z: 10, rotY: 90, cars: [{ type: 'Sedan', color: 'White' }] },
    ])
  );
  m1.tick(1 / 60);
  const c1 = m1.getCar('g0_0')!;
  assert.equal(c1.state, 'dispensing');
  approx(c1.x, -7, 1e-6);
  approx(c1.z, 10, 1e-6);
  approx(c1.rotY, 270, 1e-6);

  // rotY=-45 → gDir=(√2/2, -√2/2) → 终点 (7√2/2, 10-7√2/2)，rotY=135
  const m2 = makeModel(
    level(13, [car('Sedan', 'Blue', 8, -8, 180)], [
      { x: 0, z: 10, rotY: -45, cars: [{ type: 'Sedan', color: 'White' }] },
    ])
  );
  m2.tick(1 / 60);
  const c2 = m2.getCar('g0_0')!;
  assert.equal(c2.state, 'dispensing');
  approx(c2.x, 7 * Math.SQRT1_2, 1e-6);
  approx(c2.z, 10 - 7 * Math.SQRT1_2, 1e-6);
  approx(c2.rotY, 135, 1e-6);
});

// ===========================================================================
// 道具：刷新 / 排序 / 直升机
// ===========================================================================
test('刷新：只洗同车型的 board 车，颜色多重集不变；不同车型 / 已停车 / 车库车不变', () => {
  const events = collectEvents();
  const m = makeModel(
    level(14, [
      car('Sedan', 'Red', 5, 0, 0), // c0
      car('Sedan', 'Green', -5, 0, 0), // c1
      car('Sedan', 'Blue', -5, -5, 180), // c2
      car('Sedan', 'Yellow', 5, -5, 180), // c3 → 将被停车
      car('Bus', 'White', 0, 5, 90), // c4（单一车型不洗）
    ], [
      { x: 0, z: 20, rotY: 0, cars: [{ type: 'Minivan', color: 'Purple' }] },
    ]),
    () => 0
  );
  // 停 c3 到车位 0
  assert.deepEqual(m.handleCarTap('c3'), { kind: 'move', carId: 'c3', slotIndex: 0 });
  assert.equal(m.finishCarMove('c3'), true);
  const roleQueueBefore = m.roleQueue.slice();
  clear(events);

  const changes = m.refreshCarColors();
  // board Sedans：c0 Red、c1 Green、c2 Blue → rng=0 洗牌后 [Green, Blue, Red]
  assert.deepEqual(changes, [
    { carId: 'c0', color: 'Green' },
    { carId: 'c1', color: 'Blue' },
    { carId: 'c2', color: 'Red' },
  ]);
  assert.equal(m.getCar('c0')!.color, 'Green');
  assert.equal(m.getCar('c1')!.color, 'Blue');
  assert.equal(m.getCar('c2')!.color, 'Red');
  // 多重集不变
  assert.deepEqual(
    [m.getCar('c0')!.color, m.getCar('c1')!.color, m.getCar('c2')!.color].sort(),
    ['Blue', 'Green', 'Red']
  );
  // 不同车型 / 已停车 / 车库车不变
  assert.equal(m.getCar('c4')!.color, 'White');
  assert.equal(m.getCar('c3')!.color, 'Yellow');
  assert.equal(m.getCar('g0_0')!.color, 'Purple');
  assert.equal(m.getCar('g0_0')!.type, 'Minivan');
  // 队列（座位颜色总数）不受影响
  assert.deepEqual(m.roleQueue, roleQueueBefore);
  assert.deepEqual(events, [{ name: GameEvent.CAR_COLOR_REFRESHED, payload: { changes } }]);
});

test('刷新：某车型仅 1 辆或洗牌后颜色全同 → 无变化、不发事件', () => {
  const events = collectEvents();
  // 仅 1 辆 Sedan + 1 辆 Bus
  const m1 = makeModel(level(15, [car('Sedan', 'Blue', 5, 0, 0), car('Bus', 'White', -5, 0, 0)]), () => 0);
  clear(events);
  assert.deepEqual(m1.refreshCarColors(), []);
  assert.deepEqual(events, []);
  assert.equal(m1.getCar('c0')!.color, 'Blue');

  // 2 辆同色 Sedan：洗牌后颜色相同 → changes 为空（不发事件）
  const m2 = makeModel(level(16, [car('Sedan', 'Blue', 5, 0, 0), car('Sedan', 'Blue', -5, 0, 0)]), () => 0);
  clear(events);
  assert.deepEqual(m2.refreshCarColors(), []);
  assert.deepEqual(events, []);
  assert.equal(m2.getCar('c0')!.color, 'Blue');
  assert.equal(m2.getCar('c1')!.color, 'Blue');
});

test('排序：按车位 7→0 收集已停车未满车的剩余座位并前置，总颜色计数不变', () => {
  const events = collectEvents();
  // 队列倒序 = Green×4（C），Red×4（B），Blue×4（A）
  const m = makeModel(
    level(17, [
      car('Sedan', 'Blue', 5, 0, 0), // A c0 → 车位 0
      car('Sedan', 'Red', -5, 0, 0), // B c1 → 车位 1
      car('Sedan', 'Green', -5, -5, 180), // C c2
    ])
  );
  m.handleCarTap('c0');
  m.finishCarMove('c0');
  m.handleCarTap('c1');
  m.finishCarMove('c1');
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Green'));
  clear(events);

  m.sortRoleQueue();
  // demand：车位 1（Red×4）先于车位 0（Blue×4）；rest：Green×4
  assert.equal(m.roleQueue.length, 12);
  assert.deepEqual(m.roleQueue.slice(0, 4), new Array(4).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(4, 8), new Array(4).fill('Blue'));
  assert.deepEqual(m.roleQueue.slice(8, 12), new Array(4).fill('Green'));
  assert.deepEqual(events, [
    { name: GameEvent.ROLE_QUEUE_CHANGED, payload: { queue: m.roleQueue.slice() } },
  ]);

  // 上 1 个 Red 后 B 剩 3 座：再次排序前置 Red×3 + Blue×4，其余 Green×4
  const r = m.processBoarding();
  assert.deepEqual(r, { kind: 'boarded', carId: 'c1', roleNum: 1, capacity: 4, full: false });
  m.sortRoleQueue();
  assert.deepEqual(m.roleQueue.slice(0, 3), new Array(3).fill('Red'));
  assert.deepEqual(m.roleQueue.slice(3, 7), new Array(4).fill('Blue'));
  assert.deepEqual(m.roleQueue.slice(7), new Array(4).fill('Green'));
});

test('排序：没有已停车车时队列内容不变（仍 emit ROLE_QUEUE_CHANGED）', () => {
  const events = collectEvents();
  const m = makeModel(level(18, [car('Sedan', 'Blue', 5, 0, 0), car('Sedan', 'Red', -5, 0, 0)]));
  const before = m.roleQueue.slice();
  clear(events);
  m.sortRoleQueue();
  assert.deepEqual(m.roleQueue, before);
  assert.deepEqual(names(events), [GameEvent.ROLE_QUEUE_CHANGED]);
});

test('直升机：VIP 锁定时可用；从 board 起飞落到 VIP，上满离场后 VIP 回 locked', () => {
  const events = collectEvents();
  const m = makeModel(level(19, [car('Sedan', 'Blue', 0, 0, 0)]));
  assert.equal(m.canUseHelicopter(), true);
  clear(events);

  assert.equal(m.startHelicopter('c0'), true);
  const c0 = m.getCar('c0')!;
  assert.equal(c0.state, 'moving');
  assert.equal(c0.parkingIndex, 7);
  assert.equal(m.getParkingSlotOfCar('c0'), 7);
  assert.deepEqual(m.parkings[7], { index: 7, unlock: 'vip', state: 'inuse', carId: 'c0', carPending: true });
  assert.equal(m.canUseHelicopter(), false);
  assert.deepEqual(events, [
    { name: GameEvent.CAR_HELICOPTER_START, payload: { carId: 'c0', slotIndex: 7 } },
  ]);

  // VIP 占用时不能再起飞
  assert.equal(m.startHelicopter('c0'), false);

  clear(events);
  assert.equal(m.finishCarMove('c0'), true);
  assert.equal(c0.state, 'parked');
  assert.equal(m.parkings[7].carPending, false);
  assert.deepEqual(events, [{ name: GameEvent.CAR_PARKED, payload: { carId: 'c0', slotIndex: 7 } }]);

  clear(events);
  for (let i = 0; i < 4; i++) m.processBoarding();
  assert.equal(c0.state, 'exiting');
  assert.equal(m.parkings[7].state, 'locked');
  assert.equal(m.parkings[7].carId, null);
  assert.equal(m.canUseHelicopter(), true);
  const freed = events.find((e) => e.name === GameEvent.PARKING_FREED)!;
  assert.deepEqual(freed.payload, { index: 7, state: 'locked', vip: true });
  const full = events.find((e) => e.name === GameEvent.CAR_FULL)!;
  assert.deepEqual(full.payload, { carId: 'c0', parkingIndex: 7 });

  assert.equal(m.finishCarExit('c0'), true);
  assert.equal(m.status, 'win');
});

test('直升机：从普通停车位起飞会释放旧车位；非法目标/暂停/占用返回 false', () => {
  const events = collectEvents();
  const m = makeModel(level(20, [car('Sedan', 'Blue', 5, 0, 0), car('Sedan', 'Red', -5, 0, 0)]));
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'move', carId: 'c0', slotIndex: 0 });
  assert.equal(m.finishCarMove('c0'), true);
  clear(events);

  assert.equal(m.startHelicopter('c0'), true);
  assert.deepEqual(m.getCar('c0')!.parkingIndex, 7);
  assert.equal(m.getCar('c0')!.state, 'moving');
  assert.deepEqual(m.parkings[0], { index: 0, unlock: 'free', state: 'empty', carId: null, carPending: false });
  assert.deepEqual(names(events), [GameEvent.PARKING_FREED, GameEvent.CAR_HELICOPTER_START]);
  assert.deepEqual(events[0].payload, { index: 0, state: 'empty', vip: false });
  assert.deepEqual(events[1].payload, { carId: 'c0', slotIndex: 7 });
  assert.equal(m.finishCarMove('c0'), true);
  assert.equal(m.getCar('c0')!.parkingIndex, 7);

  // 非法目标 / VIP 已被占用
  assert.equal(m.startHelicopter('nope'), false);
  assert.equal(m.startHelicopter('c1'), false);
  assert.equal(m.startHelicopter('c0'), false);

  // 暂停时不可起飞（换一个 VIP 空闲的场景）
  const m2 = makeModel(level(21, [car('Sedan', 'Blue', 5, 0, 0)]), undefined);
  m2.setPaused(true);
  assert.equal(m2.startHelicopter('c0'), false);
  m2.setPaused(false);
  assert.equal(m2.startHelicopter('c0'), true);

  // 车库里的车不能作为目标
  const m3 = makeModel(
    level(22, [car('Sedan', 'Blue', 5, 0, 0)], [{ x: 0, z: 10, rotY: 0, cars: [{ type: 'Bus', color: 'Pink' }] }])
  );
  assert.equal(m3.startHelicopter('g0_0'), false);
});

// ===========================================================================
// 车位解锁
// ===========================================================================
test('车位解锁：4 只能 share，5/6 只能 ad，7 与 0..3 与重复解锁均失败', () => {
  const events = collectEvents();
  const m = makeModel(level(23, [car('Sedan', 'Blue', 0, 0, 0)]));
  clear(events);

  assert.equal(m.unlockParking(0, 'share'), false);
  assert.equal(m.unlockParking(3, 'ad'), false);
  assert.equal(m.unlockParking(4, 'ad'), false);
  assert.equal(m.unlockParking(5, 'share'), false);
  assert.equal(m.unlockParking(6, 'share'), false);
  assert.equal(m.unlockParking(7, 'share'), false);
  assert.equal(m.unlockParking(7, 'ad'), false);
  assert.equal(m.unlockParking(-1, 'share'), false);
  assert.equal(m.unlockParking(8, 'ad'), false);
  assert.deepEqual(events, []);

  assert.equal(m.unlockParking(4, 'share'), true);
  assert.equal(m.parkings[4].state, 'empty');
  assert.equal(m.unlockParking(4, 'share'), false);
  assert.equal(m.unlockParking(4, 'ad'), false);
  assert.equal(m.unlockParking(5, 'ad'), true);
  assert.equal(m.unlockParking(6, 'ad'), true);
  assert.equal(m.parkings[5].state, 'empty');
  assert.equal(m.parkings[6].state, 'empty');
  assert.deepEqual(events, [
    { name: GameEvent.PARKING_UNLOCKED, payload: { index: 4, method: 'share' } },
    { name: GameEvent.PARKING_UNLOCKED, payload: { index: 5, method: 'ad' } },
    { name: GameEvent.PARKING_UNLOCKED, payload: { index: 6, method: 'ad' } },
  ]);
});

test('车位解锁后可被分配：解锁 4 号位后第 5 辆车停入 4 号位', () => {
  const m = makeModel(
    level(24, [
      car('Sedan', 'Blue', 0, 0, 0),
      car('Sedan', 'Blue', -5, 0, 0),
      car('Sedan', 'Blue', 5, 0, 0),
      car('Sedan', 'Blue', 0, -5, 180),
      car('Sedan', 'Blue', -5, -5, 180),
    ])
  );
  assert.equal(m.unlockParking(4, 'share'), true);
  for (let i = 0; i < 5; i++) {
    const r = m.handleCarTap(`c${i}`);
    assert.deepEqual(r, { kind: 'move', carId: `c${i}`, slotIndex: i });
  }
  assert.equal(m.parkings[4].state, 'inuse');
  assert.equal(m.parkings[4].carId, 'c4');
  assert.equal(m.parkings[5].state, 'locked');
});

// ===========================================================================
// 暂停
// ===========================================================================
test('暂停：paused 时点车 / tick / 上车 / 直升机都不改变状态，恢复后正常', () => {
  const events = collectEvents();
  const m = makeModel(
    level(25, [car('Sedan', 'Blue', 6, 0, 0)], [
      { x: 0, z: 10, rotY: 0, cars: [{ type: 'Sedan', color: 'White' }] },
    ])
  );
  clear(events);
  m.setPaused(true);
  assert.equal(m.isPaused, true);

  assert.deepEqual(m.handleCarTap('c0'), { kind: 'ignored' });
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, false);
  assert.equal(m.getCar('g0_0')!.state, 'garage');
  assert.deepEqual(m.processBoarding(), { kind: 'none' });
  assert.equal(m.startHelicopter('c0'), false);
  assert.equal(m.getCar('c0')!.state, 'board');
  assert.deepEqual(events, []);

  m.setPaused(false);
  assert.equal(m.isPaused, false);
  assert.deepEqual(m.handleCarTap('c0'), { kind: 'move', carId: 'c0', slotIndex: 0 });
  m.tick(1 / 60);
  assert.equal(m.garages[0].busy, true);
  assert.equal(m.getCar('g0_0')!.state, 'dispensing');
  assert.deepEqual(names(events), [GameEvent.CAR_MOVE_START, GameEvent.GARAGE_DISPENSED]);
});

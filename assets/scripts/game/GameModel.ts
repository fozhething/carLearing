// 纯 TS 规则状态机（禁止 import 'cc'）：只维护数据与事件，不碰节点/动画/文件
import { EventManager } from '../core/EventManager';
import { GameEvent } from '../core/GameEvents';
import { CAR_SPECS } from './CarSpecs';
import { PARKING_COUNT, PARKING_UNLOCK, ROAD_BOUNDS } from './GameConstants';
import {
  CarColor,
  CarConfig,
  CarStateName,
  CarType,
  GarageCarConfig,
  GarageConfig,
  LevelConfig,
  ParkingSlotState,
  ParkingUnlockType,
} from './GameTypes';
import { carForward, garageForward, normalizeDeg, rayToBounds, rayVsObb, shuffleInPlace } from './GameRules';

export type ModelStatus = 'idle' | 'playing' | 'win' | 'fail';

export interface CarState {
  id: string; // 自由车 'c0'..'cN'；车库车 'g{garageIndex}_{carIndex}'
  type: CarType;
  color: CarColor;
  x: number;
  z: number;
  rotY: number;
  state: CarStateName;
  garageId: string | null; // 车库车所属车库 id，否则 null
  parkingIndex: number; // -1 或 0..7
  roleNum: number; // 已上车人数
  capacity: number; // 由 CAR_SPECS 得
}

export interface GarageState {
  id: string; // 'g0'..
  x: number;
  z: number;
  rotY: number;
  queue: GarageCarConfig[]; // 剩余待出车（不含已出车）
  total: number; // 初始数量
  remaining: number; // = queue.length（展示用）
  busy: boolean; // 正在演出出车，等待 finishDispense
}

export interface ParkingState {
  index: number;
  unlock: ParkingUnlockType;
  state: ParkingSlotState;
  carId: string | null;
  carPending: boolean; // 已预留（车正在开过来/直升机投放中）
}

export type CarTapResult =
  | { kind: 'ignored' }
  | { kind: 'blocked'; carId: string; hitCarId?: string; pushDistance: number }
  | { kind: 'no-parking'; carId: string }
  | { kind: 'move'; carId: string; slotIndex: number };

export type BoardingResult =
  | { kind: 'none' }
  | { kind: 'wait' }
  | { kind: 'boarded'; carId: string; roleNum: number; capacity: number; full: boolean }
  | { kind: 'fail'; reason: string };

const OBSTACLE_STATES: CarStateName[] = ['board', 'garage', 'dispensing'];
const GARAGE_RAY_MAX_DISTANCE = 100;
// 队首保护：同色 board 车最多只需先点走 1 辆挡车（tapDepth<=1）即视为“好点”，不重排队列；
// 需要先挪 >=2 辆挡车、被车库/互锁挡死或同色车尚未出库时才把后面的好点色块提到队首。
const FRONT_PROTECT_EASY_TAP_DEPTH = 1;

export class GameModel {
  private _rng: () => number;
  private _levelId = 0;
  private _status: ModelStatus = 'idle';
  private _isPaused = false;
  private _isSettled = false;
  private _cars: CarState[] = [];
  private _carMap: Map<string, CarState> = new Map();
  private _garages: GarageState[] = [];
  private _parkings: ParkingState[] = [];
  private _roleQueue: CarColor[] = [];

  constructor(opts?: { rng?: () => number }) {
    this._rng = opts && typeof opts.rng === 'function' ? opts.rng : Math.random;
  }

  get levelId(): number {
    return this._levelId;
  }
  get status(): ModelStatus {
    return this._status;
  }
  get isPaused(): boolean {
    return this._isPaused;
  }
  get isSettled(): boolean {
    return this._isSettled;
  }
  get cars(): CarState[] {
    return this._cars;
  }
  get garages(): GarageState[] {
    return this._garages;
  }
  get parkings(): ParkingState[] {
    return this._parkings;
  }
  get roleQueue(): CarColor[] {
    return this._roleQueue;
  }

  getCar(id: string): CarState | undefined {
    return this._carMap.get(id);
  }

  getParkingSlotOfCar(id: string): number {
    const car = this._carMap.get(id);
    if (!car) return -1;
    return car.parkingIndex >= 0 ? car.parkingIndex : -1;
  }

  // -------------------------------------------------------------------------
  // 初始化
  // -------------------------------------------------------------------------
  initLevel(config: LevelConfig): void {
    this._cars = [];
    this._carMap.clear();
    this._garages = [];
    this._parkings = [];
    this._roleQueue = [];
    this._levelId = config.levelId;
    this._status = 'playing';
    this._isPaused = false;
    this._isSettled = false;

    // 自由车 c0..cN
    const freeCars: CarState[] = [];
    const freeColors: CarColor[] = [];
    for (let i = 0; i < config.cars.length; i++) {
      const c: CarConfig = config.cars[i];
      const capacity = CAR_SPECS[c.type].seats;
      const car: CarState = {
        id: `c${i}`,
        type: c.type,
        color: c.color,
        x: c.x,
        z: c.z,
        rotY: c.rotY,
        state: 'board',
        garageId: null,
        parkingIndex: -1,
        roleNum: 0,
        capacity,
      };
      this._addCar(car);
      freeCars.push(car);
      for (let k = 0; k < capacity; k++) freeColors.push(c.color);
    }

    // 车库 g0.. 及车库内车 g{i}_{j}：车库车座位颜色按“车库顺序 + 车库内出车顺序”正序
    const garageColors: CarColor[] = [];
    for (let gi = 0; gi < config.garages.length; gi++) {
      const g: GarageConfig = config.garages[gi];
      const id = `g${gi}`;
      const queue: GarageCarConfig[] = g.cars.slice();
      this._garages.push({
        id,
        x: g.x,
        z: g.z,
        rotY: g.rotY,
        queue,
        total: queue.length,
        remaining: queue.length,
        busy: false,
      });
      for (let ci = 0; ci < g.cars.length; ci++) {
        const gc = g.cars[ci];
        const capacity = CAR_SPECS[gc.type].seats;
        this._addCar({
          id: `${id}_${ci}`,
          type: gc.type,
          color: gc.color,
          x: g.x,
          z: g.z,
          rotY: g.rotY,
          state: 'garage',
          garageId: id,
          parkingIndex: -1,
          roleNum: 0,
          capacity,
        });
        for (let k = 0; k < capacity; k++) garageColors.push(gc.color);
      }
    }

    // 车位 0..7：0..3 免费空位，4..7 锁定
    for (let i = 0; i < PARKING_COUNT; i++) {
      this._parkings.push({
        index: i,
        unlock: PARKING_UNLOCK[i],
        state: i < 4 ? 'empty' : 'locked',
        carId: null,
        carPending: false,
      });
    }

    // 乘客队列：
    // - 自由车块：若初始存在被挡自由车，按“可挪走顺序（剥离顺序）”排列；否则沿用原倒序
    // - 车库块：始终按车库出车顺序（g0 的 car0 → car1 → … → g1 …）正序排在自由车之后
    this._roleQueue = this._buildInitialRoleQueue(freeCars, freeColors, garageColors);

    EventManager.emit(GameEvent.LEVEL_INIT_DONE, {
      levelId: this._levelId,
      totalCars: this._cars.length,
      totalSeats: this._roleQueue.length,
    });
  }

  private _addCar(car: CarState): void {
    this._cars.push(car);
    this._carMap.set(car.id, car);
  }

  /**
   * 初始乘客队列生成（纯规则、确定性）：
   * - 若所有自由车初始都不被挡（如第 1 关 / 全可动合成关卡），沿用旧规则 freeColors.reverse()；
   * - 否则按 c0..cN 配置顺序做“剥洋葱”：每次选一辆不被剩余自由车或固定车库车挡住的自由车，
   *   把它的座位颜色连续放入队首；剩余互锁的车按配置倒序兜底，保证座位/颜色守恒；
   * - 车库块始终按出车顺序正序排在自由车块之后。
   */
  private _buildInitialRoleQueue(
    freeCars: CarState[],
    freeColors: CarColor[],
    garageColors: CarColor[]
  ): CarColor[] {
    if (freeCars.length <= 1) {
      return freeColors.slice().reverse().concat(garageColors);
    }
    const garageCars: CarState[] = [];
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.garageId !== null) garageCars.push(c);
    }

    let anyBlocked = false;
    for (let i = 0; i < freeCars.length; i++) {
      if (this._isBlockedAtInit(freeCars[i], this._cars)) {
        anyBlocked = true;
        break;
      }
    }
    if (!anyBlocked) {
      return freeColors.slice().reverse().concat(garageColors);
    }

    const remaining = freeCars.slice();
    const peelColors: CarColor[] = [];
    while (remaining.length > 0) {
      let pick = -1;
      for (let i = 0; i < remaining.length; i++) {
        const car = remaining[i];
        const obstacles: CarState[] = [];
        for (let j = 0; j < remaining.length; j++) {
          if (remaining[j] !== car) obstacles.push(remaining[j]);
        }
        for (let j = 0; j < garageCars.length; j++) obstacles.push(garageCars[j]);
        if (!this._isBlockedAtInit(car, obstacles)) {
          pick = i;
          break;
        }
      }
      if (pick < 0) break;
      const picked = remaining.splice(pick, 1)[0];
      for (let k = 0; k < picked.capacity; k++) peelColors.push(picked.color);
    }
    // 极端情况：剩余车形成互相阻挡环，按配置顺序倒序兜底，保证座位数与颜色计数守恒
    for (let i = remaining.length - 1; i >= 0; i--) {
      const car = remaining[i];
      for (let k = 0; k < car.capacity; k++) peelColors.push(car.color);
    }
    return peelColors.concat(garageColors);
  }

  /** 与 handleCarTap 同源的阻挡判定：给定障碍集合中是否有车挡在 car 前方 */
  private _isBlockedAtInit(car: CarState, obstacles: CarState[]): boolean {
    const fwd = carForward(car.rotY);
    const tRoad = rayToBounds(car.x, car.z, fwd.x, fwd.z, ROAD_BOUNDS);
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (!o || o === car) continue;
      if (OBSTACLE_STATES.indexOf(o.state) < 0) continue;
      const os = CAR_SPECS[o.type];
      const t = rayVsObb(car.x, car.z, fwd.x, fwd.z, {
        x: o.x,
        z: o.z,
        halfWidth: os.halfWidth,
        halfLen: os.halfLen,
        rotY: o.rotY,
        colliderCenterZ: os.colliderCenterZ,
      });
      if (t !== null && t >= 0 && t < tRoad) {
        return true;
      }
    }
    return false;
  }

  setPaused(paused: boolean): void {
    this._isPaused = !!paused;
  }

  private _canOperate(): boolean {
    return this._status === 'playing' && !this._isPaused && !this._isSettled;
  }

  // -------------------------------------------------------------------------
  // 点车挪车
  // -------------------------------------------------------------------------
  handleCarTap(carId: string): CarTapResult {
    if (!this._canOperate()) return { kind: 'ignored' };
    const car = this._carMap.get(carId);
    if (!car || car.state !== 'board') return { kind: 'ignored' };

    const spec = CAR_SPECS[car.type];
    const fwd = carForward(car.rotY);
    const tRoad = rayToBounds(car.x, car.z, fwd.x, fwd.z, ROAD_BOUNDS);

    let hitCarId: string | undefined;
    let tCar: number | null = null;
    for (let i = 0; i < this._cars.length; i++) {
      const o = this._cars[i];
      if (o.id === car.id) continue;
      if (OBSTACLE_STATES.indexOf(o.state) < 0) continue;
      const os = CAR_SPECS[o.type];
      const t = rayVsObb(car.x, car.z, fwd.x, fwd.z, {
        x: o.x,
        z: o.z,
        halfWidth: os.halfWidth,
        halfLen: os.halfLen,
        rotY: o.rotY,
        colliderCenterZ: os.colliderCenterZ,
      });
      if (t !== null && t >= 0 && (tCar === null || t < tCar)) {
        tCar = t;
        hitCarId = o.id;
      }
    }

    if (tCar !== null && tCar < tRoad) {
      const pushDistance = Math.max(0, tCar - spec.halfLen);
      EventManager.emit(GameEvent.CAR_MOVE_BLOCKED, { carId, hitCarId, pushDistance });
      return { kind: 'blocked', carId, hitCarId, pushDistance };
    }

    let slotIndex = -1;
    for (let i = 0; i < this._parkings.length; i++) {
      if (this._parkings[i].state === 'empty') {
        slotIndex = i;
        break;
      }
    }
    if (slotIndex < 0) return { kind: 'no-parking', carId };

    const parking = this._parkings[slotIndex];
    parking.state = 'inuse';
    parking.carId = carId;
    parking.carPending = true;
    car.state = 'moving';
    car.parkingIndex = slotIndex;
    EventManager.emit(GameEvent.CAR_MOVE_START, { carId, slotIndex });
    return { kind: 'move', carId, slotIndex };
  }

  finishCarMove(carId: string): boolean {
    const car = this._carMap.get(carId);
    if (!car || car.state !== 'moving') return false;
    if (car.parkingIndex < 0 || car.parkingIndex >= this._parkings.length) return false;
    const parking = this._parkings[car.parkingIndex];
    if (!parking || parking.carId !== carId) return false;
    car.state = 'parked';
    parking.carPending = false;
    EventManager.emit(GameEvent.CAR_PARKED, { carId, slotIndex: parking.index });
    return true;
  }

  // -------------------------------------------------------------------------
  // 车库出车
  // -------------------------------------------------------------------------
  tick(_dt: number): void {
    if (!this._canOperate()) return;
    for (let gi = 0; gi < this._garages.length; gi++) {
      const garage = this._garages[gi];
      if (garage.busy || garage.queue.length === 0) continue;
      const gDir = garageForward(garage.rotY);
      let blocked = false;
      for (let i = 0; i < this._cars.length; i++) {
        const o = this._cars[i];
        // 只跳过仍在本车库队列里等待出库的车（都在车库坐标）；
        // 已出库的 dispensing/board 本车库车停在出车点，应作为障碍挡住下一辆，避免同点叠车
        if (o.garageId === garage.id && o.state === 'garage') continue;
        if (OBSTACLE_STATES.indexOf(o.state) < 0) continue;
        const os = CAR_SPECS[o.type];
        const t = rayVsObb(garage.x, garage.z, gDir.x, gDir.z, {
          x: o.x,
          z: o.z,
          halfWidth: os.halfWidth,
          halfLen: os.halfLen,
          rotY: o.rotY,
          colliderCenterZ: os.colliderCenterZ,
        });
        if (t !== null && t >= 0 && t <= GARAGE_RAY_MAX_DISTANCE) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const carIndex = garage.total - garage.queue.length;
      const next = garage.queue.shift() as GarageCarConfig;
      garage.remaining = garage.queue.length;
      garage.busy = true;
      const carId = `${garage.id}_${carIndex}`;
      const tx = garage.x + gDir.x * 7;
      const tz = garage.z + gDir.z * 7;
      const rotY = normalizeDeg(garage.rotY + 180);
      const capacity = CAR_SPECS[next.type].seats;
      let car = this._carMap.get(carId);
      if (car) {
        car.state = 'dispensing';
        car.x = tx;
        car.z = tz;
        car.rotY = rotY;
        car.parkingIndex = -1;
      } else {
        // 配置异常时的兜底：补建车辆
        car = {
          id: carId,
          type: next.type,
          color: next.color,
          x: tx,
          z: tz,
          rotY,
          state: 'dispensing',
          garageId: garage.id,
          parkingIndex: -1,
          roleNum: 0,
          capacity,
        };
        this._addCar(car);
      }
      EventManager.emit(GameEvent.GARAGE_DISPENSED, {
        garageId: garage.id,
        carId,
        car: { type: next.type, color: next.color },
        remaining: garage.remaining,
      });
    }
  }

  finishDispense(carId: string): boolean {
    const car = this._carMap.get(carId);
    if (!car || car.state !== 'dispensing') return false;
    car.state = 'board';
    let garage: GarageState | undefined;
    for (let i = 0; i < this._garages.length; i++) {
      if (this._garages[i].id === car.garageId) {
        garage = this._garages[i];
        break;
      }
    }
    if (garage) {
      garage.busy = false;
      if (garage.remaining === 0) {
        EventManager.emit(GameEvent.GARAGE_EMPTY, { garageId: garage.id });
      }
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // 乘客上车 / 满车离场
  // -------------------------------------------------------------------------
  private _countEmptyParkings(): number {
    let n = 0;
    for (let i = 0; i < this._parkings.length; i++) {
      if (this._parkings[i].state === 'empty') n++;
    }
    return n;
  }

  /** 车正前方最近的一辆障碍车 id（与 handleCarTap 同源判定）；无阻挡返回 null */
  private _firstBlockerId(car: CarState): string | null {
    const fwd = carForward(car.rotY);
    const tRoad = rayToBounds(car.x, car.z, fwd.x, fwd.z, ROAD_BOUNDS);
    let hitId: string | null = null;
    let tCar: number | null = null;
    for (let i = 0; i < this._cars.length; i++) {
      const o = this._cars[i];
      if (o.id === car.id) continue;
      if (OBSTACLE_STATES.indexOf(o.state) < 0) continue;
      const os = CAR_SPECS[o.type];
      const t = rayVsObb(car.x, car.z, fwd.x, fwd.z, {
        x: o.x,
        z: o.z,
        halfWidth: os.halfWidth,
        halfLen: os.halfLen,
        rotY: o.rotY,
        colliderCenterZ: os.colliderCenterZ,
      });
      if (t !== null && t >= 0 && (tCar === null || t < tCar)) {
        tCar = t;
        hitId = o.id;
      }
    }
    if (tCar !== null && tCar < tRoad) return hitId;
    return null;
  }

  /** board 车沿阻挡链到“可直接点走”的层数：0=直接可点，1=只需先点走 1 辆挡车，Infinity=无法通过挪车解开 */
  private _tapDepthOfCar(car: CarState, memo: Map<string, number>, visiting: Set<string>): number {
    const cached = memo.get(car.id);
    if (cached !== undefined) return cached;
    if (visiting.has(car.id)) return Infinity;
    visiting.add(car.id);
    const hitId = this._firstBlockerId(car);
    let depth = 0;
    if (hitId) {
      const hit = this._carMap.get(hitId);
      if (!hit || hit.state !== 'board') {
        depth = Infinity;
      } else {
        const sub = this._tapDepthOfCar(hit, memo, visiting);
        depth = sub === Infinity ? Infinity : 1 + sub;
      }
    }
    visiting.delete(car.id);
    memo.set(car.id, depth);
    return depth;
  }

  /**
   * 某颜色当前是否“可直接上车/可点到”：
   * - 有已停车（或正在入位）的同色未满车：无需操作即可继续上客；
   * - 有空车位且场上存在未被挡住的同色 board 车：玩家点一下就能停进来。
   * onlyParked=true 时只看已停车/入位中的车（用于优先消化已占车位的车）。
   */
  private _isColorDirectlyServable(color: CarColor, emptySlots: number, onlyParked: boolean): boolean {
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.color !== color) continue;
      if (c.state === 'parked' && c.roleNum < c.capacity) return true;
      if (c.state === 'moving') return true;
    }
    if (onlyParked || emptySlots <= 0) return false;
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.state !== 'board' || c.color !== color) continue;
      if (!this._isBlockedAtInit(c, this._cars)) return true;
    }
    return false;
  }

  /**
   * 队首颜色是否“好点”：
   * - 有已停车/正在入位同色车：直接可继续上客；
   * - 有空车位且有同色 board 车：直接可点（0 层）或只需先点走 1 辆挡车（1 层），都算好点；
   * - 需要先挪 2 辆以上挡车、被车库/循环挡死、或只在车库里未出车：算难点。
   */
  private _isFrontEasilyActionable(front: CarColor, emptySlots: number): boolean {
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.color !== front) continue;
      if (c.state === 'parked' && c.roleNum < c.capacity) return true;
      if (c.state === 'moving') return true;
    }
    if (emptySlots <= 0) return false;
    const memo = new Map<string, number>();
    const visiting = new Set<string>();
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.state !== 'board' || c.color !== front) continue;
      if (this._tapDepthOfCar(c, memo, visiting) <= FRONT_PROTECT_EASY_TAP_DEPTH) return true;
    }
    return false;
  }

  /**
   * 队首保护：若队首颜色的车当前很难点到（没有已停好的同色车，且场上同色车都被挡在 2 层以上/
   * 被车库挡死/还没出车库），则把后面最近的好点色块整体提到队首：
   * 1. 先找已有已停车/入位同色车的色块（乘客可直接上车并尽快释放车位）；
   * 2. 再找有空车位且存在未被挡同色 board 车的色块（玩家点一下即可）。
   * 颜色计数守恒、其余色块相对顺序不变；无可用色块时不改动队列（保留队列原语义）。
   * 无空车位时不调整：保留“车位占满且队首无已停车同色车 → no-car-no-slot 失败”的原判定。
   */
  private _promoteServableBlockIfStalled(): boolean {
    const q = this._roleQueue;
    if (q.length === 0) return false;
    const emptySlots = this._countEmptyParkings();
    if (emptySlots <= 0) return false;
    const front = q[0];
    if (this._isFrontEasilyActionable(front, emptySlots)) return false;

    let target = -1;
    for (let pass = 0; pass < 2 && target < 0; pass++) {
      for (let i = 1; i < q.length; i++) {
        if (q[i] === q[i - 1]) continue; // 只看色块起点
        if (q[i] === front) continue;
        if (this._isColorDirectlyServable(q[i], emptySlots, pass === 0)) {
          target = i;
          break;
        }
      }
    }
    if (target < 0) return false;
    const color = q[target];
    let end = target + 1;
    while (end < q.length && q[end] === color) end++;
    this._roleQueue = q.slice(target, end).concat(q.slice(0, target), q.slice(end));
    EventManager.emit(GameEvent.ROLE_QUEUE_CHANGED, { queue: this._roleQueue.slice() });
    return true;
  }

  processBoarding(): BoardingResult {
    if (!this._canOperate()) return { kind: 'none' };
    if (this._roleQueue.length === 0) return { kind: 'none' };
    this._promoteServableBlockIfStalled();
    const frontColor = this._roleQueue[0];

    // 候选：已停车（parked）、同色、未坐满
    let best: CarState | null = null;
    // 优先 roleNum > 0 的部分载客车；同类取 parkingIndex 最小者
    let bestPartial: CarState | null = null;
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.state !== 'parked') continue;
      if (c.color !== frontColor) continue;
      if (c.roleNum >= c.capacity) continue;
      if (c.roleNum > 0) {
        if (!bestPartial || c.parkingIndex < bestPartial.parkingIndex) bestPartial = c;
      } else if (!best || c.parkingIndex < best.parkingIndex) {
        best = c;
      }
    }
    const target = bestPartial || best;
    if (!target) {
      let hasEmpty = false;
      for (let i = 0; i < this._parkings.length; i++) {
        if (this._parkings[i].state === 'empty') {
          hasEmpty = true;
          break;
        }
      }
      if (!hasEmpty) {
        const reason = 'no-car-no-slot';
        this.settleFail(reason);
        return { kind: 'fail', reason };
      }
      return { kind: 'wait' };
    }

    target.roleNum += 1;
    this._roleQueue.shift();
    const full = target.roleNum >= target.capacity;
    EventManager.emit(GameEvent.ROLE_BOARDED, {
      carId: target.id,
      parkingIndex: target.parkingIndex,
      color: frontColor,
      roleNum: target.roleNum,
      capacity: target.capacity,
      full,
    });

    if (full) {
      const slotIndex = target.parkingIndex;
      target.state = 'exiting';
      target.parkingIndex = -1;
      const parking = this._parkings[slotIndex];
      const nextState: ParkingSlotState = slotIndex === 7 ? 'locked' : 'empty';
      if (parking) {
        parking.state = nextState;
        parking.carId = null;
        parking.carPending = false;
      }
      EventManager.emit(GameEvent.PARKING_FREED, { index: slotIndex, state: nextState, vip: slotIndex === 7 });
      EventManager.emit(GameEvent.CAR_FULL, { carId: target.id, parkingIndex: slotIndex });
    }

    return { kind: 'boarded', carId: target.id, roleNum: target.roleNum, capacity: target.capacity, full };
  }

  finishCarExit(carId: string): boolean {
    const car = this._carMap.get(carId);
    if (!car || car.state !== 'exiting') return false;
    car.state = 'gone';
    EventManager.emit(GameEvent.CAR_EXITED, { carId });
    this._checkWin();
    return true;
  }

  private _checkWin(): void {
    let allGone = true;
    for (let i = 0; i < this._cars.length; i++) {
      if (this._cars[i].state !== 'gone') {
        allGone = false;
        break;
      }
    }
    if (!allGone) return;
    if (this._roleQueue.length === 0) {
      this._status = 'win';
      this.settleWin();
    } else {
      this.settleFail('no-car');
    }
  }

  settleWin(): { levelId: number } | null {
    if (this._isSettled || this._status !== 'win') return null;
    this._isSettled = true;
    EventManager.emit(GameEvent.LEVEL_WIN, { levelId: this._levelId });
    return { levelId: this._levelId };
  }

  settleFail(reason: string): boolean {
    if (this._status !== 'playing' || this._isSettled) return false;
    this._status = 'fail';
    EventManager.emit(GameEvent.LEVEL_FAIL, { levelId: this._levelId, reason });
    return true;
  }

  revive(): boolean {
    if (this._status !== 'fail') return false;
    this._status = 'playing';
    this._isPaused = false;
    this.sortRoleQueue();
    EventManager.emit(GameEvent.LEVEL_REVIVE, { levelId: this._levelId });
    return true;
  }

  // -------------------------------------------------------------------------
  // 车位解锁
  // -------------------------------------------------------------------------
  unlockParking(index: number, method: 'share' | 'ad'): boolean {
    if (index < 4 || index > 6) return false;
    const p = this._parkings[index];
    if (!p || p.state !== 'locked') return false;
    if (index === 4 && method !== 'share') return false;
    if ((index === 5 || index === 6) && method !== 'ad') return false;
    p.state = 'empty';
    EventManager.emit(GameEvent.PARKING_UNLOCKED, { index, method });
    return true;
  }

  // -------------------------------------------------------------------------
  // 道具：刷新 / 排序 / 直升机
  // -------------------------------------------------------------------------
  refreshCarColors(): Array<{ carId: string; color: CarColor }> {
    const changes: Array<{ carId: string; color: CarColor }> = [];
    const groups: Record<string, CarState[]> = {};
    const typeOrder: string[] = [];
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      if (c.state !== 'board') continue;
      if (!groups[c.type]) {
        groups[c.type] = [];
        typeOrder.push(c.type);
      }
      groups[c.type].push(c);
    }
    for (let gi = 0; gi < typeOrder.length; gi++) {
      const group = groups[typeOrder[gi]];
      if (group.length < 2) continue;
      const colors: CarColor[] = group.map((c) => c.color);
      const shuffled = colors.slice();
      shuffleInPlace(shuffled, this._rng);
      for (let i = 0; i < group.length; i++) {
        if (group[i].color !== shuffled[i]) {
          group[i].color = shuffled[i];
          changes.push({ carId: group[i].id, color: shuffled[i] });
        }
      }
    }
    if (changes.length > 0) {
      EventManager.emit(GameEvent.CAR_COLOR_REFRESHED, { changes });
    }
    return changes;
  }

  sortRoleQueue(): void {
    // 按车位索引 7→0 收集“已停车且未坐满”的车的剩余座位颜色
    const demand: CarColor[] = [];
    for (let i = this._parkings.length - 1; i >= 0; i--) {
      const p = this._parkings[i];
      if (!p || p.state !== 'inuse' || !p.carId) continue;
      const car = this._carMap.get(p.carId);
      if (!car || car.state !== 'parked' || car.roleNum >= car.capacity) continue;
      const need = car.capacity - car.roleNum;
      for (let k = 0; k < need; k++) demand.push(car.color);
    }

    const counts: Record<string, number> = {};
    for (let i = 0; i < this._roleQueue.length; i++) {
      const c = this._roleQueue[i];
      counts[c] = (counts[c] || 0) + 1;
    }

    // demand 有效部分：每种颜色最多取当前队列中实际存在的数量
    const effectiveDemand: CarColor[] = [];
    for (let i = 0; i < demand.length; i++) {
      const c = demand[i];
      if ((counts[c] || 0) > 0) {
        effectiveDemand.push(c);
        counts[c] -= 1;
      }
    }
    // 剩余颜色保持原相对顺序
    const rest: CarColor[] = [];
    for (let i = 0; i < this._roleQueue.length; i++) {
      const c = this._roleQueue[i];
      if ((counts[c] || 0) > 0) {
        rest.push(c);
        counts[c] -= 1;
      }
    }
    this._roleQueue = effectiveDemand.concat(rest);
    EventManager.emit(GameEvent.ROLE_QUEUE_CHANGED, { queue: this._roleQueue.slice() });
  }

  canUseHelicopter(): boolean {
    return this._parkings.length > 7 && this._parkings[7].state === 'locked';
  }

  startHelicopter(carId: string): boolean {
    if (!this._canOperate()) return false;
    if (!this.canUseHelicopter()) return false;
    const car = this._carMap.get(carId);
    if (!car) return false;
    if (car.state !== 'board' && car.state !== 'parked') return false;

    const oldIdx = car.parkingIndex;
    if (oldIdx >= 0 && oldIdx <= 6) {
      const oldParking = this._parkings[oldIdx];
      if (oldParking && oldParking.carId === carId) {
        oldParking.state = 'empty';
        oldParking.carId = null;
        oldParking.carPending = false;
        EventManager.emit(GameEvent.PARKING_FREED, { index: oldIdx, state: 'empty', vip: false });
      }
    }

    const vip = this._parkings[7];
    vip.unlock = 'vip';
    vip.state = 'inuse';
    vip.carId = carId;
    vip.carPending = true;
    car.state = 'moving';
    car.parkingIndex = 7;
    EventManager.emit(GameEvent.CAR_HELICOPTER_START, { carId, slotIndex: 7 });
    return true;
  }

  // -------------------------------------------------------------------------
  // GM
  // -------------------------------------------------------------------------
  forceComplete(): void {
    for (let i = 0; i < this._cars.length; i++) {
      const c = this._cars[i];
      c.state = 'gone';
      c.parkingIndex = -1;
    }
    for (let i = 0; i < this._garages.length; i++) {
      const g = this._garages[i];
      g.queue = [];
      g.remaining = 0;
      g.busy = false;
    }
    this._roleQueue = [];
    for (let i = 0; i < this._parkings.length; i++) {
      const p = this._parkings[i];
      p.carId = null;
      p.carPending = false;
      if (p.state === 'inuse') p.state = p.index === 7 ? 'locked' : 'empty';
    }
    this._status = 'win';
  }
}

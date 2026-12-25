// 纯 Node 自动游玩脚本（驱动纯 TS 的 GameModel/GameRules）：批量模拟 100 关，做规则体检并输出难度报告
// 用法：node --import ./Test/register.mjs tools/playtest.ts --levels 1-100 --runs 20 --policies free,standard,tools,full
// 约束：不修改游戏规则代码/关卡数据/prefab/scene；只读取 levels.json，写 reports/。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameModel, CarState } from '../assets/scripts/game/GameModel';
import { EventManager } from '../assets/scripts/core/EventManager';
import { GameEvent } from '../assets/scripts/core/GameEvents';
import { CAR_SPECS } from '../assets/scripts/game/CarSpecs';
import {
  CAR_COLORS,
  CAR_TYPES,
  CarColor,
  CarType,
  GarageCarConfig,
  GarageConfig,
  LevelConfig,
  isCarColor,
  isCarType,
} from '../assets/scripts/game/GameTypes';
import { PARKING_COUNT, ROAD_BOUNDS } from '../assets/scripts/game/GameConstants';
import { carForward, garageForward, rayToBounds, rayVsObb } from '../assets/scripts/game/GameRules';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..');
const LEVELS_FILE = path.join(PROJECT_ROOT, 'assets', 'resources', 'config', 'levels.json');

const OBSTACLE_STATES = ['board', 'garage', 'dispensing'];
const GARAGE_RAY_MAX_DISTANCE = 100;
const DEFAULT_LEVELS = '1-100';
const DEFAULT_RUNS = 20;
const DEFAULT_SEED = 20261226;
const DEFAULT_MAX_STEPS = 2000;
const DEFAULT_OUT = 'reports/playtest';

// ===========================================================================
// 策略配置（调难度/调 bot 时只改这里）
// ===========================================================================
export type PolicyName = 'free' | 'standard' | 'tools' | 'full';

export interface PolicyConfig {
  name: PolicyName;
  unlockShare: boolean;
  unlockAd: boolean;
  maxRefresh: number;
  maxSort: number;
  allowHelicopter: boolean;
  maxHelicopter: number;
  maxRevive: number;
}

export const POLICY_CONFIG: Record<PolicyName, PolicyConfig> = {
  free: {
    name: 'free',
    unlockShare: false,
    unlockAd: false,
    maxRefresh: 0,
    maxSort: 0,
    allowHelicopter: false,
    maxHelicopter: 0,
    maxRevive: 0,
  },
  standard: {
    name: 'standard',
    unlockShare: true,
    unlockAd: true,
    maxRefresh: 0,
    maxSort: 0,
    allowHelicopter: false,
    maxHelicopter: 0,
    maxRevive: 0,
  },
  tools: {
    name: 'tools',
    unlockShare: true,
    unlockAd: true,
    maxRefresh: 3,
    maxSort: 3,
    allowHelicopter: false,
    maxHelicopter: 0,
    maxRevive: 0,
  },
  full: {
    name: 'full',
    unlockShare: true,
    unlockAd: true,
    maxRefresh: 3,
    maxSort: 3,
    allowHelicopter: true,
    maxHelicopter: 20,
    maxRevive: 1,
  },
};

export const POLICY_NAMES: PolicyName[] = ['free', 'standard', 'tools', 'full'];
export const POLICY_DESCRIPTIONS: Record<PolicyName, string> = {
  free: '只用 0..3 免费车位；不解锁、不用道具、不复活',
  standard: '0..3 + 4(分享) + 5/6(广告) 共 7 位；可按需解锁；不用道具',
  tools: '同 standard；可用 refresh/sort，各最多 3 次',
  full: '全部能力：refresh/sort 各 3 次 + VIP 直升机（最多 20 次）+ 失败复活 1 次',
};

const GRADE_ORDER: Record<string, number> = { D: 0, C: 1, B: 2, A: 3, S: 4 };

// ===========================================================================
// 基础工具：PRNG / 时间 / 事件
// ===========================================================================
export function seededRng(seed: number): () => number {
  let t = (seed >>> 0) || 0x6d2b79f5;
  return function next(): number {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function deriveRunSeed(baseSeed: number, levelId: number, policyIndex: number, runIndex: number): number {
  return (baseSeed + levelId * 100003 + (policyIndex + 1) * 10007 + (runIndex + 1) * 997) >>> 0;
}

// ===========================================================================
// CLI 参数解析
// ===========================================================================
export interface CliOptions {
  levelsSpec: string;
  policies: PolicyName[];
  runs: number;
  seed: number;
  maxSteps: number;
  outDir: string;
  traceMode: 'off' | 'fail' | 'all';
  fuzzSteps: number;
  strict: boolean;
  verbose: boolean;
  noReport: boolean;
  unlockMode: 'at-start' | 'on-demand';
}

export function parseLevelsArg(spec: string, maxLevel = 100): number[] {
  const result: number[] = [];
  const seen = new Set<number>();
  const parts = String(spec || '').split(',');
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    if (part.indexOf('-') >= 0) {
      const seg = part.split('-');
      if (seg.length !== 2) throw new Error(`非法关卡范围: ${part}`);
      const a = Number(seg[0]);
      const b = Number(seg[1]);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1 || a > maxLevel || b > maxLevel || a > b) {
        throw new Error(`非法关卡范围: ${part}`);
      }
      for (let i = a; i <= b; i++) {
        if (!seen.has(i)) {
          seen.add(i);
          result.push(i);
        }
      }
    } else {
      const n = Number(part);
      if (!Number.isInteger(n) || n < 1 || n > maxLevel) throw new Error(`非法关卡号: ${part}`);
      if (!seen.has(n)) {
        seen.add(n);
        result.push(n);
      }
    }
  }
  if (result.length === 0) throw new Error('关卡列表为空');
  result.sort((a, b) => a - b);
  return result;
}

function parsePolicyName(v: string): PolicyName {
  const name = String(v || '').trim() as PolicyName;
  if (POLICY_NAMES.indexOf(name) < 0) throw new Error(`非法策略: ${v}（可选 free/standard/tools/full）`);
  return name;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    levelsSpec: DEFAULT_LEVELS,
    policies: [],
    runs: DEFAULT_RUNS,
    seed: DEFAULT_SEED,
    maxSteps: DEFAULT_MAX_STEPS,
    outDir: DEFAULT_OUT,
    traceMode: 'fail',
    fuzzSteps: 0,
    strict: false,
    verbose: false,
    noReport: false,
    unlockMode: 'on-demand',
  };
  const policySet: PolicyName[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--levels') opts.levelsSpec = argv[++i] ?? '';
    else if (arg === '--runs') opts.runs = Number(argv[++i]);
    else if (arg === '--seed') opts.seed = Number(argv[++i]);
    else if (arg === '--maxSteps') opts.maxSteps = Number(argv[++i]);
    else if (arg === '--out') opts.outDir = argv[++i] ?? DEFAULT_OUT;
    else if (arg === '--trace') {
      const v = argv[++i];
      if (v !== 'off' && v !== 'fail' && v !== 'all') throw new Error(`非法 --trace: ${v}`);
      opts.traceMode = v;
    } else if (arg === '--fuzz') opts.fuzzSteps = Number(argv[++i]);
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--verbose') opts.verbose = true;
    else if (arg === '--no-report') opts.noReport = true;
    else if (arg === '--policy') {
      const list = String(argv[++i] ?? '').split(',');
      for (const item of list) if (item.trim()) policySet.push(parsePolicyName(item));
    } else if (arg === '--policies') {
      const list = String(argv[++i] ?? '').split(',');
      for (const item of list) if (item.trim()) policySet.push(parsePolicyName(item));
    } else if (arg === '--unlock') {
      const v = argv[++i];
      if (v !== 'at-start' && v !== 'on-demand') throw new Error(`非法 --unlock: ${v}`);
      opts.unlockMode = v;
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  const unique: PolicyName[] = [];
  for (const p of policySet.length ? policySet : (['standard'] as PolicyName[])) {
    if (unique.indexOf(p) < 0) unique.push(p);
  }
  opts.policies = unique;
  if (!Number.isInteger(opts.runs) || opts.runs < 1) throw new Error('--runs 必须为正整数');
  if (!Number.isInteger(opts.seed) || opts.seed < 0) throw new Error('--seed 必须为非负整数');
  if (!Number.isInteger(opts.maxSteps) || opts.maxSteps < 1) throw new Error('--maxSteps 必须为正整数');
  if (!Number.isInteger(opts.fuzzSteps) || opts.fuzzSteps < 0) throw new Error('--fuzz 必须为非负整数');
  return opts;
}

function printHelp(): void {
  process.stdout.write(
    [
      '玩法自动测试与难度报告',
      '用法：node --import ./Test/register.mjs tools/playtest.ts [options]',
      '  --levels <1-100|1,2,3|1-10,20-30>  关卡范围（默认 1-100）',
      '  --policy <free|standard|tools|full> 可重复；或用 --policies a,b,c（默认 standard）',
      '  --runs <N>                         每关每策略仿真次数（默认 20）',
      '  --seed <N>                         基础随机种子（默认 20261226）',
      '  --maxSteps <N>                     单局动作上限（默认 2000）',
      '  --out <dir>                        报告输出目录（默认 reports/playtest）',
      '  --trace <off|fail|all>             轨迹输出（默认 fail：每关每策略首个失败）',
      '  --fuzz <steps>                     额外随机动作 fuzz 步数（0 关闭）',
      '  --unlock <at-start|on-demand>      解锁时机（默认 on-demand）',
      '  --strict                           存在规则不变量违例时退出码非 0',
      '  --verbose                          打印每关进度',
      '  --no-report                        只跑不写文件',
      '',
    ].join('\n')
  );
}

// ===========================================================================
// 关卡读取与静态校验
// ===========================================================================
export interface StaticValidationResult {
  errors: string[];
  levels: LevelConfig[];
  rawLevels: any[];
  stats: {
    levelCount: number;
    freeCars: number;
    garages: number;
    garageCars: number;
    totalCars: number;
    freeTypes: Record<string, number>;
    garageTypes: Record<string, number>;
  };
}

const EXPECTED_BASELINE = {
  levelCount: 100,
  freeCars: 3947,
  garages: 275,
  garageCars: 5322,
  total: 9269,
  freeTypes: { Sedan: 1864, Minivan: 1396, Bus: 687 } as Record<string, number>,
};

export function validateLevelFile(data: any, options: { checkBaseline?: boolean } = {}): StaticValidationResult {
  const checkBaseline = options.checkBaseline !== false;
  const errors: string[] = [];
  const levels: LevelConfig[] = [];
  const rawLevels: any[] = [];
  const stats = {
    levelCount: 0,
    freeCars: 0,
    garages: 0,
    garageCars: 0,
    totalCars: 0,
    freeTypes: { Sedan: 0, Bus: 0, Minivan: 0 } as Record<string, number>,
    garageTypes: { Sedan: 0, Bus: 0, Minivan: 0 } as Record<string, number>,
  };

  if (!data || typeof data !== 'object') {
    return { errors: ['顶层不是对象'], levels, rawLevels, stats };
  }
  if (data.version !== 1) errors.push(`version 应为 1，实际 ${data.version}`);
  if (!Array.isArray(data.levels)) {
    errors.push('levels 不是数组');
    return { errors, levels, rawLevels, stats };
  }
  const src = data.levels;
  rawLevels.push(...src);
  stats.levelCount = src.length;

  for (let i = 0; i < src.length; i++) {
    const lv = src[i];
    const levelId = lv && lv.levelId;
    if (!lv || typeof lv !== 'object') {
      errors.push(`第 ${i} 项不是对象`);
      continue;
    }
    if (lv.levelId !== i + 1) errors.push(`第 ${i} 项 levelId 应为 ${i + 1}，实际 ${lv.levelId}`);
    if (!Array.isArray(lv.cars) || lv.cars.length === 0) errors.push(`关卡 ${levelId} 无自由车`);
    if (!Array.isArray(lv.garages)) errors.push(`关卡 ${levelId} garages 不是数组`);

    const cars: LevelConfig['cars'] = [];
    for (const c of lv.cars || []) {
      if (!c || !isCarType(c.type)) errors.push(`关卡 ${levelId} 车型非法: ${c && c.type}`);
      else {
        stats.freeCars++;
        stats.freeTypes[c.type]++;
      }
      if (!c || !isCarColor(c.color)) errors.push(`关卡 ${levelId} 颜色非法: ${c && c.color}`);
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z) || !Number.isFinite(c.rotY)) {
        errors.push(`关卡 ${levelId} 坐标非有限数`);
      }
      if (c && isCarType(c.type) && isCarColor(c.color) && Number.isFinite(c.x) && Number.isFinite(c.z) && Number.isFinite(c.rotY)) {
        cars.push({ type: c.type, color: c.color, x: c.x, z: c.z, rotY: c.rotY });
      }
    }

    const garages: GarageConfig[] = [];
    for (const g of lv.garages || []) {
      stats.garages++;
      if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.z) || !Number.isFinite(g.rotY)) {
        errors.push(`关卡 ${levelId} 车库坐标非有限数`);
      }
      if (!g || !Array.isArray(g.cars) || g.cars.length === 0) errors.push(`关卡 ${levelId} 车库无车`);
      const gcars: GarageCarConfig[] = [];
      for (const gc of (g && g.cars) || []) {
        stats.garageCars++;
        if (!gc || !isCarType(gc.type)) errors.push(`关卡 ${levelId} 车库车型非法: ${gc && gc.type}`);
        else stats.garageTypes[gc.type]++;
        if (!gc || !isCarColor(gc.color)) errors.push(`关卡 ${levelId} 车库颜色非法: ${gc && gc.color}`);
        if (gc && isCarType(gc.type) && isCarColor(gc.color)) gcars.push({ type: gc.type, color: gc.color });
      }
      if (g && Number.isFinite(g.x) && Number.isFinite(g.z) && Number.isFinite(g.rotY)) {
        garages.push({ x: g.x, z: g.z, rotY: g.rotY, cars: gcars });
      }
    }
    levels.push({ levelId, cars, garages });
  }
  stats.totalCars = stats.freeCars + stats.garageCars;

  if (checkBaseline) {
    if (data.levelCount !== EXPECTED_BASELINE.levelCount) errors.push(`levelCount 应为 ${EXPECTED_BASELINE.levelCount}，实际 ${data.levelCount}`);
    if (stats.levelCount !== EXPECTED_BASELINE.levelCount) errors.push(`关卡数应为 ${EXPECTED_BASELINE.levelCount}，实际 ${stats.levelCount}`);
    if (stats.freeCars !== EXPECTED_BASELINE.freeCars) errors.push(`自由车应为 ${EXPECTED_BASELINE.freeCars}，实际 ${stats.freeCars}`);
    if (stats.garages !== EXPECTED_BASELINE.garages) errors.push(`车库应为 ${EXPECTED_BASELINE.garages}，实际 ${stats.garages}`);
    if (stats.garageCars !== EXPECTED_BASELINE.garageCars) errors.push(`车库内车应为 ${EXPECTED_BASELINE.garageCars}，实际 ${stats.garageCars}`);
    if (stats.totalCars !== EXPECTED_BASELINE.total) errors.push(`总数应为 ${EXPECTED_BASELINE.total}，实际 ${stats.totalCars}`);
    for (const t of Object.keys(EXPECTED_BASELINE.freeTypes)) {
      if (stats.freeTypes[t] !== EXPECTED_BASELINE.freeTypes[t]) {
        errors.push(`自由车 ${t} 应为 ${EXPECTED_BASELINE.freeTypes[t]}，实际 ${stats.freeTypes[t]}`);
      }
    }
  }
  return { errors, levels, rawLevels, stats };
}

export function loadLevels(file: string = LEVELS_FILE): StaticValidationResult {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return validateLevelFile(data);
}

// ===========================================================================
// 几何辅助与初始关卡体检
// ===========================================================================
export function countEmptySlots(model: GameModel): number {
  let n = 0;
  for (let i = 0; i < model.parkings.length; i++) if (model.parkings[i].state === 'empty') n++;
  return n;
}

export function countInuseSlots(model: GameModel): number {
  let n = 0;
  for (let i = 0; i < model.parkings.length; i++) if (model.parkings[i].state === 'inuse') n++;
  return n;
}

/** 与 GameModel.handleCarTap 相同的阻挡判定（不修改模型） */
export function analyzeTapMove(
  model: GameModel,
  car: CarState,
  emptySlots?: number
): { movable: boolean; blocked: boolean; noParking: boolean; hitCarId?: string; tCar?: number; tRoad?: number } {
  if (!car || car.state !== 'board') return { movable: false, blocked: false, noParking: false };
  const spec = CAR_SPECS[car.type];
  const fwd = carForward(car.rotY);
  const tRoad = rayToBounds(car.x, car.z, fwd.x, fwd.z, ROAD_BOUNDS);
  let tCar: number | null = null;
  let hitCarId: string | undefined;
  for (let i = 0; i < model.cars.length; i++) {
    const o = model.cars[i];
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
    return { movable: false, blocked: true, noParking: false, hitCarId, tCar, tRoad };
  }
  const empty = emptySlots === undefined ? countEmptySlots(model) : emptySlots;
  if (empty <= 0) return { movable: false, blocked: false, noParking: true, hitCarId, tCar, tRoad };
  return { movable: true, blocked: false, noParking: false, tRoad };
}

/** 返回挡住车库射线的车辆 id 列表（按模型规则：跳过本车库自己的车，任何命中都算挡住） */
export function getGarageBlockers(model: GameModel, garageId: string): string[] {
  const garage = model.garages.find((g) => g.id === garageId);
  if (!garage || garage.queue.length === 0) return [];
  const gDir = garageForward(garage.rotY);
  const blockers: string[] = [];
  for (let i = 0; i < model.cars.length; i++) {
    const o = model.cars[i];
    if (o.garageId === garage.id) continue;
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
    if (t !== null && t >= 0 && t <= GARAGE_RAY_MAX_DISTANCE) blockers.push(o.id);
  }
  return blockers;
}

export function analyzeLevelGeometry(config: LevelConfig): {
  freeCars: number;
  garageCars: number;
  garages: number;
  totalCars: number;
  totalRoles: number;
  colorCapacity: Record<string, number>;
  initialBlockedFreeCars: number;
  initialBlockedGarages: number;
  initialMovableFreeCars: number;
} {
  const model = new GameModel({ rng: seededRng(1) });
  model.initLevel(config);
  let blockedFree = 0;
  let movableFree = 0;
  for (const car of model.cars) {
    if (car.garageId) continue;
    if (car.state !== 'board') continue;
    const a = analyzeTapMove(model, car, 4);
    if (a.blocked) blockedFree++;
    else if (a.movable) movableFree++;
  }
  let blockedGarages = 0;
  for (const g of model.garages) {
    if (getGarageBlockers(model, g.id).length > 0) blockedGarages++;
  }
  const colorCapacity: Record<string, number> = {};
  for (const c of model.cars) colorCapacity[c.color] = (colorCapacity[c.color] || 0) + c.capacity;
  let garageCars = 0;
  for (const c of model.cars) if (c.garageId) garageCars++;
  return {
    freeCars: model.cars.length - garageCars,
    garageCars,
    garages: model.garages.length,
    totalCars: model.cars.length,
    totalRoles: model.roleQueue.length,
    colorCapacity,
    initialBlockedFreeCars: blockedFree,
    initialBlockedGarages: blockedGarages,
    initialMovableFreeCars: movableFree,
  };
}

// ===========================================================================
// 运行时不变量校验
// ===========================================================================
export interface InvariantViolation {
  levelId: number;
  seed: number;
  policy: string;
  step: number;
  message: string;
}

export function checkInvariants(model: GameModel): string[] {
  const out: string[] = [];
  const add = (m: string) => {
    if (out.length < 50) out.push(m);
  };
  const carMap = new Map<string, CarState>();
  for (const c of model.cars) carMap.set(c.id, c);

  // 车位
  for (let i = 0; i < model.parkings.length; i++) {
    const p = model.parkings[i];
    if (!p) {
      add(`车位 ${i} 缺失`);
      continue;
    }
    if (p.index !== i) add(`车位 ${i} index 错误: ${p.index}`);
    if (p.state !== 'locked' && p.state !== 'empty' && p.state !== 'inuse') add(`车位 ${i} state 非法: ${p.state}`);
    if (p.state === 'inuse') {
      if (!p.carId) add(`车位 ${i} inuse 但 carId 为空`);
      else {
        const car = carMap.get(p.carId);
        if (!car) add(`车位 ${i} carId=${p.carId} 不存在`);
        else if (car.parkingIndex !== i) add(`车位 ${i} carId=${p.carId} 但车.parkingIndex=${car.parkingIndex}`);
      }
    } else {
      if (p.carId) add(`车位 ${i} state=${p.state} 但 carId=${p.carId}`);
      if (p.state === 'empty' && p.carPending) add(`车位 ${i} empty 但 carPending=true`);
    }
    if (i === 7 && p.state === 'empty') add(`VIP 车位 7 不应为 empty`);
  }

  // 车辆
  let sumRoleNum = 0;
  let sumCapacity = 0;
  const colorCapacity: Record<string, number> = {};
  const colorBoarded: Record<string, number> = {};
  const garageCarCount: Record<string, number> = {};
  const garageGarageStateCount: Record<string, number> = {};
  const garageDispensingCount: Record<string, number> = {};
  for (const c of model.cars) {
    sumRoleNum += c.roleNum;
    sumCapacity += c.capacity;
    colorCapacity[c.color] = (colorCapacity[c.color] || 0) + c.capacity;
    colorBoarded[c.color] = (colorBoarded[c.color] || 0) + c.roleNum;
    if (c.garageId) {
      garageCarCount[c.garageId] = (garageCarCount[c.garageId] || 0) + 1;
      if (c.state === 'garage') garageGarageStateCount[c.garageId] = (garageGarageStateCount[c.garageId] || 0) + 1;
      if (c.state === 'dispensing') garageDispensingCount[c.garageId] = (garageDispensingCount[c.garageId] || 0) + 1;
    }
    if (typeof c.capacity !== 'number' || c.capacity !== CAR_SPECS[c.type].seats) {
      add(`车 ${c.id} capacity=${c.capacity} 与规格 ${CAR_SPECS[c.type].seats} 不符`);
    }
    if (!Number.isInteger(c.roleNum) || c.roleNum < 0 || c.roleNum > c.capacity) {
      add(`车 ${c.id} roleNum=${c.roleNum} 越界（capacity=${c.capacity}）`);
    }
    const parkedStates = c.state === 'parked' || c.state === 'moving';
    if (parkedStates) {
      if (c.parkingIndex < 0 || c.parkingIndex >= PARKING_COUNT) add(`车 ${c.id} state=${c.state} 但 parkingIndex=${c.parkingIndex}`);
      else {
        const p = model.parkings[c.parkingIndex];
        if (!p || p.state !== 'inuse' || p.carId !== c.id) {
          add(`车 ${c.id} parkingIndex=${c.parkingIndex} 与车位不一致`);
        }
      }
    } else {
      if (c.parkingIndex !== -1) add(`车 ${c.id} state=${c.state} 但 parkingIndex=${c.parkingIndex}（应为 -1）`);
    }
    if (c.state === 'board' || c.state === 'garage' || c.state === 'dispensing' || c.state === 'moving') {
      if (c.roleNum !== 0) add(`车 ${c.id} state=${c.state} 但 roleNum=${c.roleNum}（应为 0）`);
    }
    if (c.state === 'parked' && c.roleNum >= c.capacity) add(`车 ${c.id} parked 但已满 roleNum=${c.roleNum}`);
    if ((c.state === 'exiting' || c.state === 'gone') && c.roleNum !== c.capacity) {
      add(`车 ${c.id} state=${c.state} 但 roleNum=${c.roleNum}/${c.capacity}`);
    }
    if (c.state === 'garage' && !c.garageId) add(`车 ${c.id} state=garage 但无 garageId`);
  }

  // 乘客队列与颜色容量守恒
  if (model.roleQueue.length + sumRoleNum !== sumCapacity) {
    add(`乘客总数不守恒: roleQueue=${model.roleQueue.length}+boarded=${sumRoleNum} != totalSeats=${sumCapacity}`);
  }
  const queueColorCount: Record<string, number> = {};
  for (const col of model.roleQueue) queueColorCount[col] = (queueColorCount[col] || 0) + 1;
  for (const col of Object.keys(colorCapacity)) {
    const q = queueColorCount[col] || 0;
    const b = colorBoarded[col] || 0;
    if (q + b !== colorCapacity[col]) {
      add(`颜色 ${col} 容量不守恒: queue=${q}+boarded=${b} != capacity=${colorCapacity[col]}`);
    }
  }
  for (const col of Object.keys(queueColorCount)) {
    if (!(col in colorCapacity)) add(`roleQueue 存在未知颜色 ${col}`);
  }

  // 车库
  for (const g of model.garages) {
    if (g.remaining !== g.queue.length) add(`车库 ${g.id} remaining=${g.remaining} != queue.length=${g.queue.length}`);
    if ((garageCarCount[g.id] || 0) !== g.total) {
      add(`车库 ${g.id} 车辆数=${garageCarCount[g.id] || 0} != total=${g.total}`);
    }
    if ((garageGarageStateCount[g.id] || 0) !== g.queue.length) {
      add(`车库 ${g.id} state=garage 车数=${garageGarageStateCount[g.id] || 0} != queue.length=${g.queue.length}`);
    }
    if (g.busy && (garageDispensingCount[g.id] || 0) < 1) {
      add(`车库 ${g.id} busy=true 但没有同车库 dispensing 车`);
    }
  }
  return out;
}

// ===========================================================================
// 状态推进 flush 与快照
// ===========================================================================
/** 车库安全出车：若某车库已有自己的 board/dispensing 车停在出车点，则暂不 tick，避免同车库多车叠在一点（模拟玩家逐辆挪走） */
export function canSafelyTickGarages(model: GameModel): boolean {
  for (const g of model.garages) {
    if (g.busy || g.queue.length === 0) continue;
    for (const c of model.cars) {
      if (c.garageId !== g.id) continue;
      if (c.state === 'board' || c.state === 'dispensing') return false;
    }
  }
  return true;
}

export function flushModel(model: GameModel, options: { safeGarage?: boolean } = {}): void {
  const safeGarage = options.safeGarage !== false;
  let guard = 0;
  while (model.status === 'playing' && guard++ < 5000) {
    let progressed = false;

    // 1. 完成移动中的车
    for (let i = 0; i < model.cars.length; i++) {
      const c = model.cars[i];
      if (c.state === 'moving' && model.finishCarMove(c.id)) progressed = true;
    }

    // 2. 乘客上车 / 满车离场 / 胜负
    let boardingGuard = 0;
    while (model.status === 'playing' && boardingGuard++ < 10000) {
      const r = model.processBoarding();
      if (r.kind !== 'boarded') break;
      progressed = true;
      if (r.full) {
        if (model.finishCarExit(r.carId)) progressed = true;
      }
    }

    // 3. 完成已有的 dispensing
    for (let i = 0; i < model.cars.length; i++) {
      const c = model.cars[i];
      if (c.state === 'dispensing' && model.finishDispense(c.id)) progressed = true;
    }

    // 4. 车库出车（按需 tick；一次只让每个车库出一辆）
    if (model.status === 'playing' && (!safeGarage || canSafelyTickGarages(model))) {
      const leftoversBefore = model.garages.reduce((a, g) => a + g.queue.length, 0);
      model.tick(0);
      const leftoversAfter = model.garages.reduce((a, g) => a + g.queue.length, 0);
      if (leftoversAfter !== leftoversBefore) progressed = true;
      for (let i = 0; i < model.cars.length; i++) {
        const c = model.cars[i];
        if (c.state === 'dispensing' && model.finishDispense(c.id)) progressed = true;
      }
    }

    if (!progressed) break;
  }
}

function summarizeState(model: GameModel): string {
  let b = 0;
  let g = 0;
  let d = 0;
  let m = 0;
  let p = 0;
  let e = 0;
  let x = 0;
  for (const c of model.cars) {
    if (c.state === 'board') b++;
    else if (c.state === 'garage') g++;
    else if (c.state === 'dispensing') d++;
    else if (c.state === 'moving') m++;
    else if (c.state === 'parked') p++;
    else if (c.state === 'exiting') e++;
    else if (c.state === 'gone') x++;
  }
  const slots = model.parkings
    .map((s) => (s.state === 'locked' ? 'L' : s.state === 'empty' ? 'E' : `I:${s.carId || '?'}`))
    .join(' ');
  const garages = model.garages.map((gg) => `${gg.id}(q${gg.queue.length}${gg.busy ? '*' : ''})`).join(',');
  const head = model.roleQueue.slice(0, 3).join(',');
  return `q=${model.roleQueue.length}[${head}] slots=[${slots}] cars[b${b} g${g} d${d} m${m} p${p} e${e} x${x}] garages=${garages}`;
}

// ===========================================================================
// 启发式 Bot
// ===========================================================================
interface PendingAction {
  type: 'tap' | 'unlock' | 'refresh' | 'sort' | 'helicopter';
  carId?: string;
  slot?: number;
  method?: 'share' | 'ad';
  note?: string;
}

function prefixRunLength(queue: CarColor[], color: CarColor | null): number {
  if (!color) return 0;
  let n = 0;
  while (n < queue.length && queue[n] === color) n++;
  return n;
}

function eligibleLockedSlots(model: GameModel, policy: PolicyConfig): Array<{ index: number; method: 'share' | 'ad' }> {
  const res: Array<{ index: number; method: 'share' | 'ad' }> = [];
  if (policy.unlockShare) {
    const p4 = model.parkings[4];
    if (p4 && p4.state === 'locked') res.push({ index: 4, method: 'share' });
  }
  if (policy.unlockAd) {
    const p5 = model.parkings[5];
    if (p5 && p5.state === 'locked') res.push({ index: 5, method: 'ad' });
    const p6 = model.parkings[6];
    if (p6 && p6.state === 'locked') res.push({ index: 6, method: 'ad' });
  }
  return res;
}

function computeDemandQueue(model: GameModel): CarColor[] {
  const demand: CarColor[] = [];
  for (let i = model.parkings.length - 1; i >= 0; i--) {
    const p = model.parkings[i];
    if (!p || p.state !== 'inuse' || !p.carId) continue;
    const car = model.getCar(p.carId);
    if (!car || car.state !== 'parked' || car.roleNum >= car.capacity) continue;
    const need = car.capacity - car.roleNum;
    for (let k = 0; k < need; k++) demand.push(car.color);
  }
  const counts: Record<string, number> = {};
  for (const c of model.roleQueue) counts[c] = (counts[c] || 0) + 1;
  const effective: CarColor[] = [];
  for (const c of demand) {
    if ((counts[c] || 0) > 0) {
      effective.push(c);
      counts[c] -= 1;
    }
  }
  for (const c of model.roleQueue) {
    if ((counts[c] || 0) > 0) {
      effective.push(c);
      counts[c] -= 1;
    }
  }
  return effective;
}

function wouldSortChangeQueue(model: GameModel): boolean {
  const before = model.roleQueue;
  if (before.length === 0) return false;
  const after = computeDemandQueue(model);
  if (after.length !== before.length) return true;
  for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) return true;
  return false;
}

function canRefreshHelpFront(model: GameModel, front: CarColor | null, boardCars: CarState[], emptySlots: number): boolean {
  if (!front || emptySlots <= 0) return false;
  // 需要存在一个与队首同色但被阻挡的 board 车，且同车型组内至少有另一辆 board 车可换色
  let blockedSameType: Record<string, number> = {};
  for (const c of boardCars) {
    if (c.color !== front) continue;
    const a = analyzeTapMove(model, c, emptySlots);
    if (a.blocked) blockedSameType[c.type] = (blockedSameType[c.type] || 0) + 1;
  }
  const types = Object.keys(blockedSameType);
  if (types.length === 0) return false;
  for (const t of types) {
    let groupLen = 0;
    const colors = new Set<string>();
    for (const c of boardCars) {
      if (c.type === t) {
        groupLen++;
        colors.add(c.color);
      }
    }
    if (groupLen >= 2 && colors.size >= 2) return true;
  }
  return false;
}

function chooseBotAction(
  model: GameModel,
  policy: PolicyConfig,
  toolUses: { refresh: number; sort: number; helicopter: number; revive: number },
  refreshNoopCount: number
): PendingAction | null {
  const queue = model.roleQueue;
  const front: CarColor | null = queue.length > 0 ? queue[0] : null;
  const emptySlots = countEmptySlots(model);
  const boardCars: CarState[] = [];
  for (const c of model.cars) if (c.state === 'board') boardCars.push(c);

  const prefixLen = prefixRunLength(queue, front);
  const analysisCache = new Map<string, ReturnType<typeof analyzeTapMove>>();
  const getAnalysis = (car: CarState) => {
    let a = analysisCache.get(car.id);
    if (!a) {
      a = analyzeTapMove(model, car, emptySlots);
      analysisCache.set(car.id, a);
    }
    return a;
  };
  // 从一组“需要被挪开的 board 车”出发，沿阻挡链 BFS 找到能真正移动的根车
  const findMovableInBlockChain = (starts: CarState[]): CarState | null => {
    const visited = new Set<string>();
    const q: CarState[] = [];
    for (const c of starts) if (c && c.state === 'board') q.push(c);
    let qi = 0;
    while (qi < q.length) {
      const car = q[qi++];
      if (visited.has(car.id)) continue;
      visited.add(car.id);
      const a = getAnalysis(car);
      if (a.movable) return car;
      if (a.blocked && a.hitCarId) {
        const hit = model.getCar(a.hitCarId);
        if (hit && hit.state === 'board') q.push(hit);
      }
    }
    return null;
  };

  // 1. 队首同色且能正常移动的车：优先“停进去能立刻填满/释放车位”的
  const safeMatching: Array<{ car: CarState; score: number }> = [];
  const unsafeMatching: Array<{ car: CarState; score: number }> = [];
  if (front) {
    for (const car of boardCars) {
      if (car.color !== front) continue;
      const analysis = getAnalysis(car);
      if (!analysis.movable) continue;
      const remaining = car.capacity - car.roleNum;
      const willFill = prefixLen >= remaining;
      const safe = emptySlots > 1 || willFill;
      let score = 0;
      if (willFill) score += 10000;
      if (safe) score += 5000;
      if (car.capacity <= prefixLen) score += 2500;
      score += (1000 * Math.min(prefixLen, remaining)) / Math.max(1, remaining);
      score -= car.capacity * 10 + car.roleNum * 5;
      (safe ? safeMatching : unsafeMatching).push({ car, score });
    }
  }
  const byScore = (a: { car: CarState; score: number }, b: { car: CarState; score: number }) =>
    b.score - a.score || (a.car.id < b.car.id ? -1 : a.car.id > b.car.id ? 1 : 0);
  if (safeMatching.length > 0) {
    safeMatching.sort(byScore);
    return { type: 'tap', carId: safeMatching[0].car.id, note: '匹配队首(安全)' };
  }

  // 2. 排序道具：有已停车未满车且能改变队首时使用
  if (policy.maxSort > 0 && toolUses.sort < policy.maxSort && wouldSortChangeQueue(model)) {
    return { type: 'sort', note: '重排队列以匹配已停车' };
  }

  // 3. 刷新道具：队首同色车被挡住时，尝试把颜色换到同车型其它车上
  if (
    policy.maxRefresh > 0 &&
    toolUses.refresh < policy.maxRefresh &&
    refreshNoopCount < 2 &&
    canRefreshHelpFront(model, front, boardCars, emptySlots)
  ) {
    return { type: 'refresh', note: '队首同色车被挡，尝试刷新' };
  }

  // 4. 直升机（full）：队首同色车无法安全正常停入时，用 VIP 位投放
  const matchingBoard = front ? boardCars.filter((c) => c.color === front) : [];
  if (policy.allowHelicopter && toolUses.helicopter < policy.maxHelicopter && model.canUseHelicopter()) {
    if (matchingBoard.length > 0) {
      const blockedOnes = matchingBoard.filter((c) => !getAnalysis(c).movable);
      const pool = blockedOnes.length > 0 ? blockedOnes : matchingBoard;
      const sorted = pool.slice().sort((a, b) => {
        const wa = a.capacity - a.roleNum;
        const wb = b.capacity - b.roleNum;
        return wb - wa || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });
      return { type: 'helicopter', carId: sorted[0].id, note: '队首同色车用直升机投放 VIP' };
    }
  }

  // 5. 非队首同色的兜底：优先沿阻挡链挪走“挡住队首同色车”或“挡住车库”的关键车
  //    （仅当至少还剩 2 个空位，避免把最后一格占满直接触发 no-car-no-slot）
  if (emptySlots >= 2) {
    // 5.1 队首同色车被挡时：沿阻挡链找能移动的根车，优先挪它
    if (front) {
      const blockedMatching = matchingBoard
        .filter((c) => getAnalysis(c).blocked)
        .slice()
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      if (blockedMatching.length > 0) {
        const root = findMovableInBlockChain(blockedMatching);
        if (root && root.color !== front) {
          return { type: 'tap', carId: root.id, note: '挪开队首同色车的阻挡车' };
        }
      }
    }

    // 5.2 车库被挡时：沿阻挡链找能移动的根车清开车库射线
    const blockedGarageBlockers: Record<string, number> = {};
    for (const g of model.garages) {
      if (g.busy || g.queue.length === 0) continue;
      const blockers = getGarageBlockers(model, g.id);
      for (const id of blockers) blockedGarageBlockers[id] = (blockedGarageBlockers[id] || 0) + 1;
    }
    const blockerCars = boardCars
      .filter((c) => blockedGarageBlockers[c.id])
      .sort(
        (a, b) =>
          blockedGarageBlockers[b.id] - blockedGarageBlockers[a.id] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    if (blockerCars.length > 0) {
      const root = findMovableInBlockChain(blockerCars);
      if (root) {
        return { type: 'tap', carId: root.id, note: '挪开挡住车库的 board 车' };
      }
    }

    // 5.3 其余可移动 board 车：按“颜色在队列中最早出现的位置”优先，其次 id 排序
    const firstIndex: Record<string, number> = {};
    for (let i = 0; i < queue.length; i++) {
      if (!(queue[i] in firstIndex)) firstIndex[queue[i]] = i;
    }
    const others = boardCars
      .filter((c) => c.color !== front)
      .sort((a, b) => {
        const ia = a.color in firstIndex ? firstIndex[a.color] : 1e9;
        const ib = b.color in firstIndex ? firstIndex[b.color] : 1e9;
        return ia - ib || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });
    for (const car of others) {
      if (getAnalysis(car).movable) {
        return { type: 'tap', carId: car.id, note: '兜底挪车' };
      }
    }
  }

  // 6. full 兜底：无正常可动时用直升机挪走挡车库/其他车的 board 车（颜色需仍在队列中）
  if (policy.allowHelicopter && toolUses.helicopter < policy.maxHelicopter && model.canUseHelicopter()) {
    const remainingColors = new Set(model.roleQueue);
    const candidates = boardCars.filter((c) => remainingColors.has(c.color));
    if (candidates.length > 0) {
      candidates.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { type: 'helicopter', carId: candidates[0].id, note: '兜底直升机挪车' };
    }
  }

  // 7. 最后手段：占满最后一格的队首匹配车（可能随后失败，但已无其它动作）
  if (unsafeMatching.length > 0) {
    unsafeMatching.sort(byScore);
    return { type: 'tap', carId: unsafeMatching[0].car.id, note: '匹配队首(最后一格风险)' };
  }

  return null;
}

// ===========================================================================
// 单局自动游玩
// ===========================================================================
export interface ActionLogEntry {
  step: number;
  action: string;
  detail?: string;
  snapshot?: string;
}

export interface RunOptions {
  policy: PolicyName;
  seed: number;
  maxSteps?: number;
  traceMode?: 'off' | 'fail' | 'all';
  unlockMode?: 'at-start' | 'on-demand';
  collectTrace?: boolean;
}

export interface RunResult {
  levelId: number;
  policy: PolicyName;
  seed: number;
  result: 'win' | 'fail';
  failReason: string | null;
  failDetail?: string;
  steps: number;
  moves: number;
  tapsBlocked: number;
  tapsNoParking: number;
  tapsIgnored: number;
  rolesBoarded: number;
  totalRoles: number;
  carsExited: number;
  totalCars: number;
  peakParked: number;
  unlocks: { share: number; ad: number };
  toolUses: { refresh: number; sort: number; helicopter: number; revive: number };
  garageDispensed: number;
  durationMs: number;
  refreshCalls: number;
  refreshNoop: number;
  sortCalls: number;
  sortNoop: number;
  invariants: InvariantViolation[];
  actions?: ActionLogEntry[];
  finalSnapshot?: string;
}

export function runSingle(config: LevelConfig, opts: RunOptions): RunResult {
  const policy = POLICY_CONFIG[opts.policy];
  if (!policy) throw new Error(`未知策略: ${opts.policy}`);
  const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
  const unlockMode = opts.unlockMode ?? 'on-demand';
  const collectTrace = opts.collectTrace === true || (opts.traceMode !== undefined && opts.traceMode !== 'off');
  const startMs = nowMs();

  const model = new GameModel({ rng: seededRng(opts.seed) });
  const counters = {
    rolesBoarded: 0,
    carsExited: 0,
    garageDispensed: 0,
    lastFailReason: '',
  };
  const target = {};
  const onBoarded = () => {
    counters.rolesBoarded++;
  };
  const onExited = () => {
    counters.carsExited++;
  };
  const onDispensed = () => {
    counters.garageDispensed++;
  };
  const onFail = (payload: any) => {
    if (payload && typeof payload.reason === 'string') counters.lastFailReason = payload.reason;
  };
  EventManager.on(GameEvent.ROLE_BOARDED, onBoarded, target);
  EventManager.on(GameEvent.CAR_EXITED, onExited, target);
  EventManager.on(GameEvent.GARAGE_DISPENSED, onDispensed, target);
  EventManager.on(GameEvent.LEVEL_FAIL, onFail, target);

  const invariants: InvariantViolation[] = [];
  const addViolations = (step: number, list: string[]) => {
    for (const msg of list) {
      invariants.push({ levelId: config.levelId, seed: opts.seed, policy: policy.name, step, message: msg });
    }
  };
  const actions: ActionLogEntry[] = [];
  const logAction = (action: string, detail?: string, snapshot?: string) => {
    if (!collectTrace) return;
    actions.push({ step: actions.length, action, detail, snapshot });
  };

  let result: 'win' | 'fail' = 'fail';
  let failReason: string | null = null;
  let failDetail: string | undefined;
  let steps = 0;
  let moves = 0;
  let tapsBlocked = 0;
  let tapsNoParking = 0;
  let tapsIgnored = 0;
  let peakParked = 0;
  const unlocks = { share: 0, ad: 0 };
  const toolUses = { refresh: 0, sort: 0, helicopter: 0, revive: 0 };
  let refreshCalls = 0;
  let refreshNoop = 0;
  let sortCalls = 0;
  let sortNoop = 0;

  try {
    model.initLevel(config);
    const totalRoles = model.roleQueue.length;
    const totalCars = model.cars.length;
    addViolations(0, checkInvariants(model));

    // at-start 解锁
    if (unlockMode === 'at-start') {
      const eligible = eligibleLockedSlots(model, policy);
      for (const u of eligible) {
        if (model.unlockParking(u.index, u.method)) {
          steps++;
          if (u.method === 'share') unlocks.share++;
          else unlocks.ad++;
          logAction('unlock', `${u.method} slot ${u.index}`, collectTrace ? summarizeState(model) : undefined);
        }
      }
    }

    flushModel(model);
    peakParked = Math.max(peakParked, countInuseSlots(model));
    addViolations(steps, checkInvariants(model));

    let reviveUsedOnce = false;
    let refreshNoopAtSameState = 0;
    let guard = 0;
    while (true) {
      guard++;
      if (guard > maxSteps * 4 + 50) {
        failReason = 'max-steps';
        failDetail = 'action guard exceeded';
        break;
      }

      if (model.status === 'fail') {
        if (policy.maxRevive > 0 && toolUses.revive < policy.maxRevive) {
          if (model.revive()) {
            toolUses.revive++;
            reviveUsedOnce = true;
            logAction('revive', `previous fail: ${counters.lastFailReason || 'unknown'}`, collectTrace ? summarizeState(model) : undefined);
            flushModel(model);
            peakParked = Math.max(peakParked, countInuseSlots(model));
            addViolations(steps, checkInvariants(model));
            continue;
          }
        }
        break;
      }
      if (model.status === 'win') break;
      if (model.status !== 'playing') break;

      if (steps >= maxSteps) {
        failReason = 'max-steps';
        break;
      }

      // on-demand 解锁：空位 <=1 且有可解锁车位时，提前解锁，避免刚停满就触发 no-car-no-slot 失败
      if (unlockMode === 'on-demand') {
        const emptyNow = countEmptySlots(model);
        if (emptyNow <= 1) {
          const eligible = eligibleLockedSlots(model, policy);
          if (eligible.length > 0) {
            const u = eligible[0];
            if (model.unlockParking(u.index, u.method)) {
              steps++;
              if (u.method === 'share') unlocks.share++;
              else unlocks.ad++;
              logAction('unlock', `${u.method} slot ${u.index}`, collectTrace ? summarizeState(model) : undefined);
              flushModel(model);
              peakParked = Math.max(peakParked, countInuseSlots(model));
              addViolations(steps, checkInvariants(model));
              continue;
            }
          }
        }
      }

      const action = chooseBotAction(model, policy, toolUses, refreshNoopAtSameState);
      if (!action) {
        // 无可用动作：区分卡死原因（无车可点 / 车库被堵 / 有车但全被挡且无空位）
        let allGone = true;
        let hasNonGone = false;
        let hasBoard = false;
        for (const c of model.cars) {
          if (c.state !== 'gone') {
            allGone = false;
            hasNonGone = true;
          }
          if (c.state === 'board') hasBoard = true;
        }
        if (allGone && model.roleQueue.length > 0) {
          failReason = 'no-car';
          failDetail = 'all cars gone but queue remains';
        } else {
          failReason = 'stuck-no-move';
          let queueGarages = 0;
          let blockedGarages = 0;
          for (const g of model.garages) {
            if (g.queue.length === 0) continue;
            queueGarages++;
            if (g.busy || getGarageBlockers(model, g.id).length > 0) blockedGarages++;
          }
          if (queueGarages > 0 && blockedGarages === queueGarages) {
            failDetail = 'garage-blocked';
          } else if (hasBoard) {
            failDetail = 'no-movable-car';
          } else if (hasNonGone) {
            failDetail = 'no-board-car';
          } else {
            failDetail = 'no-cars';
          }
        }
        break;
      }

      if (action.type === 'tap') {
        const res = model.handleCarTap(action.carId as string);
        if (res.kind === 'move') {
          model.finishCarMove(action.carId as string);
          steps++;
          moves++;
          logAction('tap', `${action.carId} -> slot ${res.slotIndex}${action.note ? ' (' + action.note + ')' : ''}`, collectTrace ? summarizeState(model) : undefined);
        } else if (res.kind === 'blocked') {
          tapsBlocked++;
          refreshNoopAtSameState = 0;
          logAction('tap-blocked', `${action.carId} hit ${res.hitCarId || '?'}`, collectTrace ? summarizeState(model) : undefined);
        } else if (res.kind === 'no-parking') {
          tapsNoParking++;
          logAction('tap-no-parking', `${action.carId}`, collectTrace ? summarizeState(model) : undefined);
        } else {
          tapsIgnored++;
          logAction('tap-ignored', `${action.carId}`, collectTrace ? summarizeState(model) : undefined);
        }
      } else if (action.type === 'unlock') {
        const ok = model.unlockParking(action.slot as number, action.method as 'share' | 'ad');
        if (ok) {
          steps++;
          if (action.method === 'share') unlocks.share++;
          else unlocks.ad++;
          logAction('unlock', `${action.method} slot ${action.slot}`, collectTrace ? summarizeState(model) : undefined);
        }
      } else if (action.type === 'refresh') {
        const changes = model.refreshCarColors();
        toolUses.refresh++;
        refreshCalls++;
        steps++;
        if (changes.length === 0) {
          refreshNoop++;
          refreshNoopAtSameState++;
        } else {
          refreshNoopAtSameState = 0;
        }
        logAction('refresh', `changes=${changes.length}${action.note ? ' (' + action.note + ')' : ''}`, collectTrace ? summarizeState(model) : undefined);
      } else if (action.type === 'sort') {
        const before = model.roleQueue.join(',');
        model.sortRoleQueue();
        toolUses.sort++;
        sortCalls++;
        steps++;
        if (model.roleQueue.join(',') === before) sortNoop++;
        logAction('sort', `len=${model.roleQueue.length}${action.note ? ' (' + action.note + ')' : ''}`, collectTrace ? summarizeState(model) : undefined);
      } else if (action.type === 'helicopter') {
        const ok = model.startHelicopter(action.carId as string);
        if (ok) {
          model.finishCarMove(action.carId as string);
          toolUses.helicopter++;
          steps++;
          logAction('helicopter', `${action.carId} -> VIP${action.note ? ' (' + action.note + ')' : ''}`, collectTrace ? summarizeState(model) : undefined);
        } else {
          tapsIgnored++;
          logAction('helicopter-fail', `${action.carId}`, collectTrace ? summarizeState(model) : undefined);
        }
      }

      flushModel(model);
      peakParked = Math.max(peakParked, countInuseSlots(model));
      addViolations(steps, checkInvariants(model));
    }

    if (model.status === 'win') {
      result = 'win';
      failReason = null;
    } else if (model.status === 'fail') {
      result = 'fail';
      failReason = failReason || counters.lastFailReason || 'other';
      // 若满车/无车位失败后又复活却无任何动作
      if (reviveUsedOnce && failReason === 'stuck-no-move') {
        failDetail = failDetail || 'stuck after revive';
      }
    } else {
      result = 'fail';
      if (!failReason) {
        if (steps >= maxSteps) failReason = 'max-steps';
        else if (counters.lastFailReason) failReason = counters.lastFailReason;
        else failReason = 'other';
      }
    }
    // 仅保留报告约定的 5 种 failReason
    if (result === 'fail' && ['no-car-no-slot', 'no-car', 'stuck-no-move', 'max-steps'].indexOf(failReason || '') < 0) {
      failDetail = failDetail || `raw reason=${failReason}`;
      failReason = 'other';
    }

    const finalSnapshot = summarizeState(model);
    const durationMs = Math.max(0, nowMs() - startMs);
    return {
      levelId: config.levelId,
      policy: policy.name,
      seed: opts.seed,
      result,
      failReason: result === 'win' ? null : failReason,
      failDetail,
      steps,
      moves,
      tapsBlocked,
      tapsNoParking,
      tapsIgnored,
      rolesBoarded: counters.rolesBoarded,
      totalRoles,
      carsExited: counters.carsExited,
      totalCars,
      peakParked,
      unlocks,
      toolUses,
      garageDispensed: counters.garageDispensed,
      durationMs,
      refreshCalls,
      refreshNoop,
      sortCalls,
      sortNoop,
      invariants,
      actions: collectTrace ? actions : undefined,
      finalSnapshot,
    };
  } finally {
    EventManager.targetOff(target);
  }
}

// ===========================================================================
// 非法操作 / 边界行为探测（每关跑一遍短序列）
// ===========================================================================
export function probeIllegalOperations(config: LevelConfig, seed = 1): { checks: number; failures: string[] } {
  const failures: string[] = [];
  let checks = 0;
  const expect = (cond: any, msg: string) => {
    checks++;
    if (!cond) failures.push(`L${config.levelId}: ${msg}`);
  };

  // 1. 解锁相关
  {
    const m = new GameModel({ rng: seededRng(seed) });
    m.initLevel(config);
    expect(m.unlockParking(4, 'ad') === false, '4 号位用 ad 解锁应失败');
    expect(m.unlockParking(5, 'share') === false, '5 号位用 share 解锁应失败');
    expect(m.unlockParking(0, 'share') === false, '0 号免费位解锁应失败');
    expect(m.unlockParking(7, 'share') === false, '7 号 VIP 位解锁应失败');
    expect(m.unlockParking(99, 'share') === false, '越界车位 99 应失败');
    expect(m.unlockParking(-1, 'ad') === false, '越界车位 -1 应失败');
    expect(m.parkings[4].state === 'locked' && m.parkings[5].state === 'locked', '非法解锁不应改状态');
    expect(m.unlockParking(4, 'share') === true, '4 号 share 解锁应成功');
    expect(m.unlockParking(4, 'share') === false, '4 号重复解锁应失败');
    expect(m.parkings[4].state === 'empty', '解锁后 4 号应为 empty');
    expect(m.unlockParking(5, 'ad') === true, '5 号 ad 解锁应成功');
    expect(m.unlockParking(6, 'ad') === true, '6 号 ad 解锁应成功');
  }

  // 2. 暂停与错误状态操作
  {
    const m = new GameModel({ rng: seededRng(seed + 1) });
    m.initLevel(config);
    m.setPaused(true);
    expect(m.handleCarTap('c0').kind === 'ignored', '暂停时点车应 ignored');
    expect(m.processBoarding().kind === 'none', '暂停时 processBoarding 应 none');
    const before = m.cars.map((c) => `${c.id}:${c.state}`).join('|');
    m.tick(0);
    expect(m.cars.map((c) => `${c.id}:${c.state}`).join('|') === before, '暂停时 tick 不应改变状态');
    m.setPaused(false);

    expect(m.handleCarTap('__missing__').kind === 'ignored', '不存在车辆应 ignored');
    if (m.garages.length > 0 && m.cars.some((c) => c.state === 'garage')) {
      const gCar = m.cars.find((c) => c.state === 'garage') as CarState;
      expect(m.handleCarTap(gCar.id).kind === 'ignored', '车库内车点车应 ignored');
    }
    expect(m.finishCarMove('c0') === false, 'board 车 finishCarMove 应 false');
    expect(m.finishDispense('c0') === false, 'board 车 finishDispense 应 false');
    expect(m.finishCarExit('c0') === false, 'board 车 finishCarExit 应 false');
    expect(m.finishCarMove('__missing__') === false, '不存在车 finishCarMove 应 false');
    expect(m.startHelicopter('__missing__') === false, '不存在车 startHelicopter 应 false');
    if (m.cars.length > 1) {
      expect(m.startHelicopter('c0') === true, 'slot7 空闲时对 c0 startHelicopter 应成功');
      expect(m.finishCarMove('c0') === true, '直升机后 finishCarMove 应成功');
      expect(m.startHelicopter('c1') === false, 'slot7 被占后 startHelicopter 应失败');
      expect(m.canUseHelicopter() === false, 'slot7 被占后 canUseHelicopter 应 false');
    }
    expect(m.revive() === false, '非 fail 状态 revive 应 false');
  }

  // 3. 失败与复活
  {
    const m = new GameModel({ rng: seededRng(seed + 2) });
    m.initLevel(config);
    expect(m.settleFail('probe') === true, 'playing 时 settleFail 应成功');
    expect(m.status === 'fail', 'settleFail 后 status 应为 fail');
    expect(m.handleCarTap('c0').kind === 'ignored', 'fail 后点车应 ignored');
    expect(m.processBoarding().kind === 'none', 'fail 后 processBoarding 应 none');
    expect(m.revive() === true, 'fail 后 revive 应成功');
    expect(m.status === 'playing', 'revive 后应回到 playing');
    expect(m.settleWin() === null, '非 win 状态 settleWin 应返回 null');
  }

  return { checks, failures };
}

// ===========================================================================
// 规则体检探针（刷新/排序空放、复活语义、车库叠车）
// ===========================================================================
export interface RuleProbeFindings {
  sortNoopWithoutParkedCar: boolean;
  refreshNoopWithNoSwapRng: { levelId: number; changes: number };
  reviveOnlyReorders: { beforeQueue: string; afterQueue: string; beforeCars: string; afterCars: string };
  garageQueueMismatch: { levels: number; totalWithGarage: number; examples: string[] };
  garageStacking: {
    reproduced: boolean;
    synthetic?: boolean;
    levelId?: number;
    carIds?: string[];
    x?: number;
    z?: number;
    tapA?: string;
    tapB?: string;
    note: string;
  };
}

export function runRuleProbes(levels: LevelConfig[]): RuleProbeFindings {
  // 1) 没有已停车未满车时 sortRoleQueue 是空放
  const m1 = new GameModel({ rng: seededRng(1) });
  m1.initLevel(levels[0]);
  const q0 = m1.roleQueue.join(',');
  m1.sortRoleQueue();
  const sortNoopWithoutParkedCar = m1.roleQueue.join(',') === q0;

  // 2) refreshCarColors 在不换位的 rng 下返回空 changes（UI 仍消耗广告）
  const m2 = new GameModel({ rng: () => 0.9999999 });
  m2.initLevel(levels[0]);
  const changes = m2.refreshCarColors();
  const refreshNoopWithNoSwapRng = { levelId: levels[0].levelId, changes: changes.length };

  // 3) revive 只重排队列，不改车/车位
  const m3 = new GameModel({ rng: seededRng(1) });
  m3.initLevel(levels[0]);
  const beforeQueue = m3.roleQueue.join(',');
  const beforeCars = m3.cars.map((c) => `${c.id}:${c.state}:${c.roleNum}`).join('|');
  m3.settleFail('probe');
  m3.revive();
  const reviveOnlyReorders = {
    beforeQueue,
    afterQueue: m3.roleQueue.join(','),
    beforeCars,
    afterCars: m3.cars.map((c) => `${c.id}:${c.state}:${c.roleNum}`).join('|'),
  };

  // 3.1) 队列倒序 vs 车库出车顺序：队首颜色来自最后一辆车（通常是最后一个车库的队尾车），
  //      统计“队首颜色前缀长度 > 场上 free/board 车该颜色总容量，且第一个出库车颜色不是队首色”的关卡数
  let mismatchLevels = 0;
  let totalWithGarage = 0;
  const mismatchExamples: string[] = [];
  for (const cfg of levels) {
    if (!cfg.garages || cfg.garages.length === 0) continue;
    totalWithGarage++;
    const mm = new GameModel({ rng: seededRng(1) });
    mm.initLevel(cfg);
    const q = mm.roleQueue;
    if (q.length === 0) continue;
    const front = q[0];
    const prefix = prefixRunLength(q, front);
    let boardCap = 0;
    for (const c of mm.cars) {
      if (!c.garageId && c.color === front) boardCap += c.capacity;
    }
    const firstGarageCar = mm.garages[0].queue[0];
    let lastGarageColor: CarColor | null = null;
    const lastGarage = mm.garages[mm.garages.length - 1];
    if (lastGarage && lastGarage.queue.length > 0) {
      const lastQueueRaw = cfg.garages[cfg.garages.length - 1].cars;
      lastGarageColor = lastQueueRaw[lastQueueRaw.length - 1].color;
    }
    if (
      lastGarageColor === front &&
      prefix > boardCap &&
      firstGarageCar &&
      firstGarageCar.color !== front
    ) {
      mismatchLevels++;
      if (mismatchExamples.length < 8) {
        mismatchExamples.push(`L${cfg.levelId}(队首${front}×${prefix}，场上容量${boardCap}，首个出库${firstGarageCar.color})`);
      }
    }
  }
  const garageQueueMismatch = {
    levels: mismatchLevels,
    totalWithGarage,
    examples: mismatchExamples,
  };

  // 4) 同车库连续出车叠在一点的探测：先扫真实关卡，扫不到再用最小合成关卡验证模型规则
  let garageStacking: RuleProbeFindings['garageStacking'] = {
    reproduced: false,
    note: '未找到可复现关卡',
  };
  for (const cfg of levels) {
    if (garageStacking.reproduced) break;
    if (!cfg.garages || cfg.garages.length === 0) continue;
    // 真实关卡只在能清开射线时尝试；大多数关卡初始阻挡较深，下面用合成最小关卡兜底复现
    const m = new GameModel({ rng: seededRng(1) });
    m.initLevel(cfg);
    // 先把挡住第一个车库存量射线的 board 车停走（最多可用空位 4 个）
    let moved = 0;
    let guard = 0;
    while (guard++ < 20) {
      const g = m.garages.find((gg) => gg.queue.length > 0 && getGarageBlockers(m, gg.id).length > 0);
      if (!g) break;
      const blockers = getGarageBlockers(m, g.id);
      let did = false;
      for (const id of blockers) {
        const car = m.getCar(id);
        if (!car || car.state !== 'board' || countEmptySlots(m) <= 0) continue;
        const r = m.handleCarTap(id);
        if (r.kind === 'move') {
          m.finishCarMove(id);
          moved++;
          did = true;
          break;
        }
      }
      if (!did) break;
      // 停走后可能立即触发 boarding/fail；若 fail 停止
      if (m.status !== 'playing') break;
    }
    if (m.status !== 'playing') continue;
    const g = m.garages.find((gg) => gg.queue.length >= 2 && getGarageBlockers(m, gg.id).length === 0);
    if (!g) continue;
    // 连续 tick + finishDispense，不挪走第一辆，观察是否叠在同一点
    const dispensedIds: string[] = [];
    for (let k = 0; k < 2; k++) {
      const before = g.queue.length;
      // 只关心这个车库：若其它车库也被 tick 出车不影响本探测
      m.tick(0);
      if (g.queue.length === before) break;
      for (const c of m.cars) {
        if (c.state === 'dispensing' && c.garageId === g.id) {
          m.finishDispense(c.id);
          dispensedIds.push(c.id);
        }
        if (c.state === 'dispensing') m.finishDispense(c.id);
      }
    }
    if (dispensedIds.length >= 2) {
      const a = m.getCar(dispensedIds[0]) as CarState;
      const b = m.getCar(dispensedIds[1]) as CarState;
      const samePos = Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6;
      if (samePos && a.state === 'board' && b.state === 'board') {
        const tapA = m.handleCarTap(a.id).kind;
        const tapB = m.handleCarTap(b.id).kind;
        garageStacking = {
          reproduced: true,
          levelId: cfg.levelId,
          carIds: [a.id, b.id],
          x: a.x,
          z: a.z,
          tapA,
          tapB,
          note: `同车库连续出车后 ${a.id}/${b.id} 同点(${a.x.toFixed(2)},${a.z.toFixed(2)})，点车结果 ${tapA}/${tapB}`,
        };
      }
    }
  }
  if (!garageStacking.reproduced) {
    // 合成最小关卡：1 个无阻挡车库（2 辆车）+ 1 辆远处自由车
    const synth: LevelConfig = {
      levelId: 0,
      cars: [{ type: 'Sedan', color: 'Blue', x: 8, z: 8, rotY: 0 }],
      garages: [
        {
          x: 0,
          z: 0,
          rotY: 0,
          cars: [
            { type: 'Sedan', color: 'Blue' },
            { type: 'Sedan', color: 'Green' },
          ],
        },
      ],
    };
    const sm = new GameModel({ rng: seededRng(1) });
    sm.initLevel(synth);
    sm.tick(0);
    for (const c of sm.cars) if (c.state === 'dispensing') sm.finishDispense(c.id);
    sm.tick(0);
    for (const c of sm.cars) if (c.state === 'dispensing') sm.finishDispense(c.id);
    const a = sm.getCar('g0_0') as CarState;
    const b = sm.getCar('g0_1') as CarState;
    if (a && b && a.state === 'board' && b.state === 'board' && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6) {
      const tapA = sm.handleCarTap(a.id).kind;
      const tapB = sm.handleCarTap(b.id).kind;
      garageStacking = {
        reproduced: true,
        synthetic: true,
        carIds: [a.id, b.id],
        x: a.x,
        z: a.z,
        tapA,
        tapB,
        note: `合成最小关卡（1 车库 2 车无阻挡）连续 tick 出车后 ${a.id}/${b.id} 同点(${a.x.toFixed(2)},${a.z.toFixed(2)})，点车结果 ${tapA}/${tapB}（互相阻挡）`,
      };
    }
  }
  return {
    sortNoopWithoutParkedCar,
    refreshNoopWithNoSwapRng,
    reviveOnlyReorders,
    garageQueueMismatch,
    garageStacking,
  };
}

// ===========================================================================
// 随机 fuzz（可选）
// ===========================================================================
export function runFuzz(
  config: LevelConfig,
  steps: number,
  seed: number
): { steps: number; violations: InvariantViolation[]; errors: string[]; terminal: string } {
  const violations: InvariantViolation[] = [];
  const errors: string[] = [];
  const rng = seededRng(seed);
  const model = new GameModel({ rng: seededRng(seed + 1) });
  try {
    model.initLevel(config);
    const check = (step: number) => {
      for (const msg of checkInvariants(model)) {
        violations.push({ levelId: config.levelId, seed, policy: 'fuzz', step, message: msg });
      }
    };
    check(0);
    for (let step = 0; step < steps; step++) {
      if (model.status !== 'playing') break;
      const roll = Math.floor(rng() * 14);
      const pick = () => model.cars[Math.floor(rng() * Math.max(1, model.cars.length))];
      try {
        if (roll === 0) {
          const c = pick();
          if (c) {
            const r = model.handleCarTap(c.id);
            if (r.kind === 'move' && rng() < 0.85) model.finishCarMove(c.id);
          }
        } else if (roll === 1) {
          const c = pick();
          if (c) model.finishCarMove(c.id);
        } else if (roll === 2) {
          const c = pick();
          if (c) model.finishDispense(c.id);
        } else if (roll === 3) {
          model.tick(0);
        } else if (roll === 4) {
          model.processBoarding();
        } else if (roll === 5) {
          const idx = Math.floor(rng() * 10) - 1;
          model.unlockParking(idx, rng() < 0.5 ? 'share' : 'ad');
        } else if (roll === 6) {
          model.refreshCarColors();
        } else if (roll === 7) {
          model.sortRoleQueue();
        } else if (roll === 8) {
          const c = pick();
          if (c && model.startHelicopter(c.id) && rng() < 0.8) model.finishCarMove(c.id);
        } else if (roll === 9) {
          if (model.status === 'fail') model.revive();
          else if (rng() < 0.15) model.settleFail('fuzz');
        } else if (roll === 10) {
          model.setPaused(!model.isPaused);
        } else if (roll === 11) {
          model.handleCarTap('__bad__');
        } else if (roll === 12) {
          flushModel(model);
        } else {
          const c = pick();
          if (c) model.handleCarTap(c.id);
        }
      } catch (e: any) {
        errors.push(`step ${step} action ${roll}: ${e && e.message ? e.message : String(e)}`);
        break;
      }
      check(step + 1);
      if (violations.length > 20) break;
    }
  } catch (e: any) {
    errors.push(`fatal: ${e && e.message ? e.message : String(e)}`);
  }
  return { steps, violations, errors, terminal: model.status };
}

// ===========================================================================
// 运行统计与报告
// ===========================================================================
export interface PolicyStats {
  runs: number;
  wins: number;
  winRate: number;
  avgSteps: number;
  medianSteps: number;
  minSteps: number;
  maxSteps: number;
  avgMoves: number;
  avgRolesBoardedRatio: number;
  avgPeakParked: number;
  failReasons: Record<string, number>;
  stuckRate: number;
  avgUnlockShare: number;
  avgUnlockAd: number;
  avgRefresh: number;
  avgSort: number;
  avgHelicopter: number;
  avgRevive: number;
  refreshCalls: number;
  refreshNoop: number;
  sortCalls: number;
  sortNoop: number;
  samples: { fastestWinSeed: number | null; slowestWinSeed: number | null; failSeed: number | null };
  runsData: Array<{
    seed: number;
    result: 'win' | 'fail';
    failReason: string | null;
    steps: number;
    moves: number;
    rolesBoarded: number;
    totalRoles: number;
    carsExited: number;
    totalCars: number;
    peakParked: number;
    unlocks: { share: number; ad: number };
    toolUses: { refresh: number; sort: number; helicopter: number; revive: number };
    failDetail?: string;
  }>;
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  let s = 0;
  for (const n of nums) s += n;
  return s / nums.length;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const a = nums.slice().sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function summarizeRuns(runs: RunResult[]): PolicyStats {
  const total = runs.length;
  const wins = runs.filter((r) => r.result === 'win');
  const winSteps = wins.map((r) => r.steps);
  const failSteps = runs.filter((r) => r.result === 'fail').map((r) => r.steps);
  const stepsForAvg = wins.length > 0 ? winSteps : failSteps;
  const failReasons: Record<string, number> = {};
  for (const r of runs) {
    if (r.result === 'fail') {
      const key = r.failReason || 'other';
      failReasons[key] = (failReasons[key] || 0) + 1;
    }
  }
  const stuckRuns = runs.filter(
    (r) => r.result === 'fail' && (r.failReason === 'stuck-no-move' || r.failReason === 'max-steps')
  ).length;
  const fastest = wins.length ? wins.reduce((a, b) => (b.steps < a.steps ? b : a)) : null;
  const slowest = wins.length ? wins.reduce((a, b) => (b.steps > a.steps ? b : a)) : null;
  const failSample = runs.find((r) => r.result === 'fail') || null;
  return {
    runs: total,
    wins: wins.length,
    winRate: total ? round4(wins.length / total) : 0,
    avgSteps: round2(avg(stepsForAvg)),
    medianSteps: round2(median(stepsForAvg)),
    minSteps: stepsForAvg.length ? Math.min(...stepsForAvg) : 0,
    maxSteps: stepsForAvg.length ? Math.max(...stepsForAvg) : 0,
    avgMoves: round2(avg(runs.map((r) => r.moves))),
    avgRolesBoardedRatio: round4(avg(runs.map((r) => (r.totalRoles ? r.rolesBoarded / r.totalRoles : 0)))),
    avgPeakParked: round2(avg(runs.map((r) => r.peakParked))),
    failReasons,
    stuckRate: total ? round4(stuckRuns / total) : 0,
    avgUnlockShare: round2(avg(runs.map((r) => r.unlocks.share))),
    avgUnlockAd: round2(avg(runs.map((r) => r.unlocks.ad))),
    avgRefresh: round2(avg(runs.map((r) => r.toolUses.refresh))),
    avgSort: round2(avg(runs.map((r) => r.toolUses.sort))),
    avgHelicopter: round2(avg(runs.map((r) => r.toolUses.helicopter))),
    avgRevive: round2(avg(runs.map((r) => r.toolUses.revive))),
    refreshCalls: runs.reduce((a, r) => a + r.refreshCalls, 0),
    refreshNoop: runs.reduce((a, r) => a + r.refreshNoop, 0),
    sortCalls: runs.reduce((a, r) => a + r.sortCalls, 0),
    sortNoop: runs.reduce((a, r) => a + r.sortNoop, 0),
    samples: {
      fastestWinSeed: fastest ? fastest.seed : null,
      slowestWinSeed: slowest ? slowest.seed : null,
      failSeed: failSample ? failSample.seed : null,
    },
    runsData: runs.map((r) => ({
      seed: r.seed,
      result: r.result,
      failReason: r.failReason,
      steps: r.steps,
      moves: r.moves,
      rolesBoarded: r.rolesBoarded,
      totalRoles: r.totalRoles,
      carsExited: r.carsExited,
      totalCars: r.totalCars,
      peakParked: r.peakParked,
      unlocks: { ...r.unlocks },
      toolUses: { ...r.toolUses },
      ...(r.failDetail ? { failDetail: r.failDetail } : {}),
    })),
  };
}

export interface DifficultyResult {
  score: number | null;
  grade: string;
  tags: string[];
  basis?: {
    winRateStandard: number;
    avgStepsStandard: number;
    winRateFree: number;
    toolDependence: number;
  };
}

export function computeDifficulty(policies: Record<string, PolicyStats>): DifficultyResult {
  const std = policies.standard;
  if (!std) return { score: null, grade: '-', tags: [] };
  const free = policies.free;
  const tools = policies.tools;
  const full = policies.full;
  const winStd = std.winRate;
  const avgStd = std.avgSteps;
  const winFree = free ? free.winRate : winStd;
  const toolDependence = tools ? Math.max(0, Math.min(1, tools.winRate - std.winRate)) : 0;
  let score = 50 * (1 - winStd) + 20 * Math.min(1, avgStd / 100) + 15 * (1 - winFree) + 15 * toolDependence;
  score = Math.max(0, Math.min(100, Math.round(score * 10) / 10));
  let grade: string;
  if (winStd < 0.2 || avgStd > 80) grade = 'S';
  else if (winStd < 0.5) grade = 'A';
  else if (winStd < 0.8) grade = 'B';
  else if (winStd >= 0.95 && avgStd <= 15) grade = 'D';
  else if (avgStd <= 30) grade = 'C';
  else grade = 'B';

  const tags: string[] = [];
  if (free && free.winRate + 0.2 < winStd && std.avgUnlockShare + std.avgUnlockAd > 0) tags.push('需广告/分享车位');
  if (tools && tools.winRate - winStd >= 0.2) tags.push('依赖道具');
  if (full) {
    if (full.winRate - winStd >= 0.2 && (!tools || full.winRate - tools.winRate >= 0.15)) tags.push('依赖VIP/直升机');
    else if (full.winRate - winStd >= 0.2) tags.push('依赖道具/复活');
  }
  if (std.runs >= 4 && winStd > 0.05 && winStd < 0.95) tags.push('随机性大');
  if (std.stuckRate >= 0.3) tags.push('易卡死');
  return {
    score,
    grade,
    tags,
    basis: { winRateStandard: winStd, avgStepsStandard: avgStd, winRateFree: winFree, toolDependence },
  };
}

export interface LevelReport {
  levelId: number;
  stats: {
    freeCars: number;
    garageCars: number;
    garages: number;
    totalCars: number;
    totalRoles: number;
    colorCapacity: Record<string, number>;
    initialBlockedFreeCars: number;
    initialBlockedGarages: number;
    initialMovableFreeCars: number;
  };
  policies: Record<string, PolicyStats>;
  difficulty: DifficultyResult;
  invariants: { violations: InvariantViolation[] };
}

export interface CurveAnomaly {
  fromLevel: number;
  toLevel: number;
  types: string[];
  details: string[];
}

export interface RuleChecksReport {
  staticValidation: { passed: boolean; errors: string[]; summary: any };
  invariants: { violations: InvariantViolation[]; count: number };
  illegalOps: { checks: number; failures: string[] };
  fuzz?: { levels: number; stepsPerLevel: number; violations: number; errors: string[] };
  probes: RuleProbeFindings;
  findings: string[];
}

export interface PlaytestReport {
  meta: {
    generatedAt: string;
    seed: number;
    runsPerLevel: number;
    levels: number[];
    policies: PolicyName[];
    unlockMode: string;
    maxSteps: number;
    traceMode: string;
    fuzzSteps: number;
    command: string;
    durationMs: number;
  };
  summary: {
    totalRuns: number;
    winRate: number;
    failReasons: Record<string, number>;
    invariantViolations: number;
    levelsCount: number;
  };
  levels: LevelReport[];
  curves: {
    anomalies: CurveAnomaly[];
    hardest: Array<{ levelId: number; score: number; grade: string; winRateStandard: number; avgStepsStandard: number }>;
    easiest: Array<{ levelId: number; score: number; grade: string; winRateStandard: number; avgStepsStandard: number }>;
    gradeDistribution: Record<string, number>;
  };
  ruleChecks: RuleChecksReport;
  tracesSaved?: string[];
}

export interface PlaytestOptions extends CliOptions {
  levelIds: number[];
  levelData?: StaticValidationResult;
}

export function buildPlaytestReport(options: PlaytestOptions): PlaytestReport {
  const startMs = nowMs();
  const validation = options.levelData || loadLevels();
  const levelList = validation.levels.filter((l) => options.levelIds.indexOf(l.levelId) >= 0);
  const traces: Array<{ levelId: number; policy: PolicyName; seed: number; result: RunResult }> = [];
  const firstFailSaved: Record<string, boolean> = {};
  const allInvariantViolations: InvariantViolation[] = [];
  const totalFailReasons: Record<string, number> = {};
  let totalRuns = 0;
  let totalWins = 0;

  const illegalOps = { checks: 0, failures: [] as string[] };
  const levelReports: LevelReport[] = [];

  for (let li = 0; li < levelList.length; li++) {
    const config = levelList[li];
    const geometry = analyzeLevelGeometry(config);
    const policies: Record<string, PolicyStats> = {};
    const levelViolations: InvariantViolation[] = [];

    // 非法操作短序列（每关一遍）
    const probe = probeIllegalOperations(config, 1);
    illegalOps.checks += probe.checks;
    illegalOps.failures.push(...probe.failures);

    for (let pi = 0; pi < options.policies.length; pi++) {
      const policyName = options.policies[pi];
      const runs: RunResult[] = [];
      for (let ri = 0; ri < options.runs; ri++) {
        const seed = deriveRunSeed(options.seed, config.levelId, pi, ri);
        const result = runSingle(config, {
          policy: policyName,
          seed,
          maxSteps: options.maxSteps,
          traceMode: options.traceMode,
          unlockMode: options.unlockMode,
          collectTrace: options.traceMode !== 'off',
        });
        runs.push(result);
        totalRuns++;
        if (result.result === 'win') totalWins++;
        else {
          const key = result.failReason || 'other';
          totalFailReasons[key] = (totalFailReasons[key] || 0) + 1;
        }
        levelViolations.push(...result.invariants);
        allInvariantViolations.push(...result.invariants);

        if (result.result === 'fail' && options.traceMode !== 'off') {
          const key = `${config.levelId}:${policyName}`;
          if (options.traceMode === 'all' || !firstFailSaved[key]) {
            firstFailSaved[key] = true;
            traces.push({ levelId: config.levelId, policy: policyName, seed, result });
          }
        }
        if (options.verbose && ri === 0) {
          process.stdout.write(
            `L${config.levelId} ${policyName}: ${result.result}${result.failReason ? '(' + result.failReason + ')' : ''} steps=${result.steps}\n`
          );
        }
      }
      const stats = summarizeRuns(runs);
      policies[policyName] = stats;
      // 避免把全部 runsData 塞进报告导致过大：保留但精简为已有字段（默认 20 runs × 100 关 × 4 约 8000 条，可控）
    }

    const difficulty = computeDifficulty(policies);
    levelReports.push({
      levelId: config.levelId,
      stats: {
        freeCars: geometry.freeCars,
        garageCars: geometry.garageCars,
        garages: geometry.garages,
        totalCars: geometry.totalCars,
        totalRoles: geometry.totalRoles,
        colorCapacity: geometry.colorCapacity,
        initialBlockedFreeCars: geometry.initialBlockedFreeCars,
        initialBlockedGarages: geometry.initialBlockedGarages,
        initialMovableFreeCars: geometry.initialMovableFreeCars,
      },
      policies,
      difficulty,
      invariants: { violations: levelViolations },
    });
  }

  // 规则探针（100 关文件；只用已加载的完整关卡列表）
  const probes = runRuleProbes(validation.levels);

  // 可选 fuzz
  let fuzzReport: RuleChecksReport['fuzz'];
  const fuzzViolations: InvariantViolation[] = [];
  const fuzzErrors: string[] = [];
  if (options.fuzzSteps > 0) {
    for (let li = 0; li < levelList.length; li++) {
      const config = levelList[li];
      const seed = deriveRunSeed(options.seed, config.levelId, 99, 0);
      const fr = runFuzz(config, options.fuzzSteps, seed);
      fuzzViolations.push(...fr.violations);
      fuzzErrors.push(...fr.errors);
    }
    fuzzReport = {
      levels: levelList.length,
      stepsPerLevel: options.fuzzSteps,
      violations: fuzzViolations.length,
      errors: fuzzErrors,
    };
  }

  // 曲线与异常
  const byId = new Map<number, LevelReport>();
  for (const lr of levelReports) byId.set(lr.levelId, lr);
  const sortedIds = levelReports.map((l) => l.levelId).sort((a, b) => a - b);
  const anomalies: CurveAnomaly[] = [];
  for (let i = 1; i < sortedIds.length; i++) {
    const prev = byId.get(sortedIds[i - 1]) as LevelReport;
    const cur = byId.get(sortedIds[i]) as LevelReport;
    if (cur.levelId !== prev.levelId + 1) continue;
    const types: string[] = [];
    const details: string[] = [];
    const pStd = prev.policies.standard;
    const cStd = cur.policies.standard;
    if (prev.stats.totalCars > 0 && cur.stats.totalCars > prev.stats.totalCars * 1.5) {
      types.push('车辆数骤增');
      details.push(`车辆 ${prev.stats.totalCars}→${cur.stats.totalCars}`);
    }
    if (pStd && cStd) {
      if (pStd.avgSteps > 0 && cStd.avgSteps > pStd.avgSteps * 1.5) {
        types.push('步数骤增');
        details.push(`avgSteps ${pStd.avgSteps}→${cStd.avgSteps}`);
      } else if (pStd.avgSteps > 0 && cStd.avgSteps < pStd.avgSteps * 0.5) {
        types.push('步数骤降');
        details.push(`avgSteps ${pStd.avgSteps}→${cStd.avgSteps}`);
      }
      if (pStd.winRate - cStd.winRate > 0.3) {
        types.push('胜率骤降');
        details.push(`standard 胜率 ${(pStd.winRate * 100).toFixed(1)}%→${(cStd.winRate * 100).toFixed(1)}%`);
      }
    }
    if (prev.difficulty.grade in GRADE_ORDER && cur.difficulty.grade in GRADE_ORDER) {
      const diff = Math.abs(GRADE_ORDER[cur.difficulty.grade] - GRADE_ORDER[prev.difficulty.grade]);
      if (diff >= 2) {
        types.push('等级跳档');
        details.push(`等级 ${prev.difficulty.grade}→${cur.difficulty.grade}`);
      }
    }
    if (types.length) anomalies.push({ fromLevel: prev.levelId, toLevel: cur.levelId, types, details });
  }

  const withScore = levelReports.filter((l) => l.difficulty.score !== null) as Array<
    LevelReport & { difficulty: { score: number; grade: string } }
  >;
  const hardest = withScore
    .slice()
    .sort(
      (a, b) =>
        b.difficulty.score - a.difficulty.score ||
        ((b.policies.standard?.winRate ?? 0) - (a.policies.standard?.winRate ?? 0))
    )
    .slice(0, 10)
    .map((l) => ({
      levelId: l.levelId,
      score: l.difficulty.score,
      grade: l.difficulty.grade,
      winRateStandard: l.policies.standard ? l.policies.standard.winRate : 0,
      avgStepsStandard: l.policies.standard ? l.policies.standard.avgSteps : 0,
    }));
  const easiest = withScore
    .slice()
    .sort((a, b) => a.difficulty.score - b.difficulty.score || a.levelId - b.levelId)
    .slice(0, 10)
    .map((l) => ({
      levelId: l.levelId,
      score: l.difficulty.score,
      grade: l.difficulty.grade,
      winRateStandard: l.policies.standard ? l.policies.standard.winRate : 0,
      avgStepsStandard: l.policies.standard ? l.policies.standard.avgSteps : 0,
    }));
  const gradeDistribution: Record<string, number> = {};
  for (const l of levelReports) gradeDistribution[l.difficulty.grade] = (gradeDistribution[l.difficulty.grade] || 0) + 1;

  // 规则/体验可疑点结论（证据驱动）
  const findings: string[] = [];
  if (anomalies.length > 0) {
    for (const a of anomalies.slice(0, 8)) {
      findings.push(`L${a.fromLevel}→L${a.toLevel} 难度断崖/突变：${a.types.join('、')}（${a.details.join('；')}）`);
    }
  }
  const lowStd = levelReports
    .filter((l) => l.policies.standard && l.policies.standard.winRate < 0.5)
    .sort((a, b) => (a.policies.standard as PolicyStats).winRate - (b.policies.standard as PolicyStats).winRate);
  if (lowStd.length > 0) {
    const sample = lowStd.slice(0, 5).map((l) => {
      const std = l.policies.standard as PolicyStats;
      const free = l.policies.free;
      const tools = l.policies.tools;
      const full = l.policies.full;
      return `L${l.levelId}(standard=${(std.winRate * 100).toFixed(0)}%${free ? `,free=${(free.winRate * 100).toFixed(0)}%` : ''}${tools ? `,tools=${(tools.winRate * 100).toFixed(0)}%` : ''}${full ? `,full=${(full.winRate * 100).toFixed(0)}%` : ''})`;
    });
    findings.push(
      `standard 胜率 <50% 的关卡共 ${lowStd.length} 个，示例：${sample.join(' ')}；需结合 trace 区分 bot 策略局限与真实关卡难度。`
    );
  }
  findings.push(
    `排序道具空放：无已停车未满车时 sortRoleQueue 不改变队列（探针=${probes.sortNoopWithoutParkedCar}）；实际 bot 使用 sort ${levelReports.reduce((a, l) => a + (l.policies.tools?.sortCalls || 0) + (l.policies.full?.sortCalls || 0), 0)} 次，其中无效 ${levelReports.reduce((a, l) => a + (l.policies.tools?.sortNoop || 0) + (l.policies.full?.sortNoop || 0), 0)} 次。`
  );
  findings.push(
    `刷新道具空放：L${probes.refreshNoopWithNoSwapRng.levelId} 在 rng 不交换时 refreshCarColors 返回 changes=${probes.refreshNoopWithNoSwapRng.changes}（UI 侧仍可能消耗广告）；实际 bot 使用 refresh ${levelReports.reduce((a, l) => a + (l.policies.tools?.refreshCalls || 0) + (l.policies.full?.refreshCalls || 0), 0)} 次，changes=0 共 ${levelReports.reduce((a, l) => a + (l.policies.tools?.refreshNoop || 0) + (l.policies.full?.refreshNoop || 0), 0)} 次。`
  );
  const reviveRuns = levelReports.reduce(
    (a, l) => a + (l.policies.full?.runsData || []).filter((r) => r.toolUses.revive > 0).length,
    0
  );
  const reviveWins = levelReports.reduce(
    (a, l) => a + (l.policies.full?.runsData || []).filter((r) => r.toolUses.revive > 0 && r.result === 'win').length,
    0
  );
  findings.push(
    `复活语义：revive() 只把 status 改回 playing 并 sortRoleQueue，不改车/车位（队列 ${probes.reviveOnlyReorders.beforeQueue === probes.reviveOnlyReorders.afterQueue ? '未变' : '仅重排'}，车辆状态 ${probes.reviveOnlyReorders.beforeCars === probes.reviveOnlyReorders.afterCars ? '未变' : '变化'}）；full 策略复活 ${reviveRuns} 局、最终通关 ${reviveWins} 局。代码上 no-car 失败在颜色容量守恒下几乎不可达（所有车满员离场必然队列为空）。`
  );
  if (probes.garageStacking.reproduced) {
    findings.push(
      `车库同点叠车：${probes.garageStacking.note}。同车库连续出车会叠在同一点并互相阻挡（高风险规则问题）。`
    );
  } else {
    findings.push(
      `车库同点叠车已修复（第十二次施工阶段 0）：tick 只跳过仍在本车库队列里的 garage 车，已出库的 dispensing/board 本车库车会挡住下一辆；合成最小关卡连续 tick 只出一辆、前车挪走后才能出下一辆，探针 reproduced=false（未复现叠车）。`
    );
  }
  // 各策略总体口径
  const policySummary = options.policies.map((p) => {
    const entries = levelReports.filter((l) => l.policies[p]);
    const runs = entries.reduce((a, l) => a + (l.policies[p]?.runs || 0), 0);
    const wins = entries.reduce((a, l) => a + (l.policies[p]?.wins || 0), 0);
    const levelWinCount = entries.filter((l) => (l.policies[p]?.wins || 0) > 0).length;
    return `${p}=${runs ? ((wins / runs) * 100).toFixed(1) : 0}%（有胜局关卡 ${levelWinCount}/${entries.length}）`;
  });
  findings.push(
    `策略总体：${policySummary.join('，')}；standard 之外 free/tools/full 的差异用于判断广告车位/道具/VIP 依赖，但由于 bot 为启发式，低胜率不等于关卡无解，需结合本报告 S 级数量（${gradeDistribution.S || 0} 个）/车辆数/阻挡链等证据人工复核。`
  );
  const allZeroLevels = levelReports.filter(
    (l) => options.policies.every((p) => !l.policies[p] || l.policies[p].winRate === 0)
  );
  if (allZeroLevels.length > 0) {
    findings.push(
      `所有已测策略均 0 胜的关卡 ${allZeroLevels.length} 个（示例：${allZeroLevels.slice(0, 10).map((l) => 'L' + l.levelId).join(',')}）；这些关卡要么存在规则/关卡设计上的硬门槛（如车库被超过可用车位数量的车挡住、队首颜色/阻挡链顺序冲突、可用车位不足），要么超出当前 bot 启发式能力，需人工用 trace 抽查。`
    );
  }
  if (probes.garageQueueMismatch.levels > 0) {
    findings.push(
      `队列倒序 vs 车库出车顺序：${probes.garageQueueMismatch.levels}/${probes.garageQueueMismatch.totalWithGarage} 个含车库关卡中，队首颜色前缀超过场上同色车总容量（必须等车库车），而队首颜色来自最后一个车库的队尾车、首个出库车颜色却不同；示例：${probes.garageQueueMismatch.examples.join(' ')}。`
    );
  } else if (probes.garageQueueMismatch.totalWithGarage > 0) {
    findings.push(
      `队列顺序已对齐（第十二次施工阶段 1）：${probes.garageQueueMismatch.totalWithGarage} 个含车库关卡中，0 关出现“队首颜色必须等队尾车库车且首个出库车颜色不同”的倒序错配；自由车块仍倒序在前，车库块按出车顺序正序在后。`
    );
  }
  const stuckDetailCounts: Record<string, number> = {};
  for (const l of levelReports) {
    for (const p of options.policies) {
      const st = l.policies[p];
      if (!st) continue;
      for (const r of st.runsData) {
        if (r.failReason === 'stuck-no-move' && r.failDetail) {
          stuckDetailCounts[r.failDetail] = (stuckDetailCounts[r.failDetail] || 0) + 1;
        }
      }
    }
  }
  findings.push(
    `卡死原因分类（stuck-no-move 的 failDetail）：${Object.keys(stuckDetailCounts).length ? Object.entries(stuckDetailCounts).map(([k, v]) => `${k}:${v}`).join('，') : '无'}。模型不会因“无合法动作”自动判负，这类局面由 bot 识别为 stuck-no-move；若 ` +
      `garage-blocked 占比高说明车库射线被挡死，若 no-movable-car 占比高说明剩余棋盘车互相阻挡/无空位。`
  );
  const levelsWithBlockedGarage = levelReports.filter((l) => l.stats.initialBlockedGarages > 0).length;
  const levelsWithBlockedFreeCar = levelReports.filter((l) => l.stats.initialBlockedFreeCars > 0).length;
  findings.push(
    `几何体检：${levelsWithBlockedFreeCar}/${levelReports.length} 关初始存在被挡自由车；${levelsWithBlockedGarage}/${levelReports.length} 关初始车库里至少 1 个车库射线被挡（bot 会优先挪走挡车库的车；若因此卡死会归类为 stuck-no-move，并记录在 trace 中）。`
  );
  const carCounts = levelReports.map((l) => l.stats.totalCars);
  const minCars = Math.min(...carCounts);
  const maxCars = Math.max(...carCounts);
  const maxGarages = Math.max(...levelReports.map((l) => l.stats.garages));
  findings.push(`数据边界：${levelReports.length} 关车辆总数 ${minCars}~${maxCars}，车库数最大 ${maxGarages}；L1(4 车) 与后续 50+ 车关卡之间存在明显数量断崖。`);
  const heliTotal = levelReports.reduce(
    (a, l) => a + (l.policies.full?.runsData || []).reduce((b, r) => b + r.toolUses.helicopter, 0),
    0
  );
  const fullBetterLevels = levelReports.filter(
    (l) =>
      l.policies.full &&
      l.policies.tools &&
      l.policies.full.winRate - l.policies.tools.winRate >= 0.2
  ).length;
  findings.push(
    `VIP/直升机：full 策略共使用直升机 ${heliTotal} 次；full 相对 tools 胜率提升 ≥20% 的关卡有 ${fullBetterLevels} 个，说明部分关卡强依赖 VIP 位；模型 startHelicopter 不检查射线阻挡，可把被挡/无空位车直接投放到 slot7，且 slot7 只有该车满员离场后才恢复 locked 可再次使用。`
  );
  const delayedRevive = levelReports.reduce(
    (a, l) => a + (l.policies.full?.runsData || []).filter((r) => r.toolUses.revive > 0 && r.result === 'fail').length,
    0
  );
  findings.push(
    `失败判定与复活：所有运行中 no-car-no-slot 失败 ${totalFailReasons['no-car-no-slot'] || 0} 局（多发生在最后一格停车风险/无同色可停）；full 复活 ${reviveRuns} 局，其中复活后仍失败 ${delayedRevive} 局；revive() 不会补充车位或改变车状态，仅靠重排队列，对硬性阻挡/格子不足基本无效。`
  );
  findings.push(
    `颜色容量守恒：所有运行不变量违例 ${allInvariantViolations.length} 条（应为 0）；每关同色座位容量与队列+已上车人数保持一致。`
  );

  const report: PlaytestReport = {
    meta: {
      generatedAt: new Date().toISOString(),
      seed: options.seed,
      runsPerLevel: options.runs,
      levels: levelList.map((l) => l.levelId),
      policies: options.policies,
      unlockMode: options.unlockMode,
      maxSteps: options.maxSteps,
      traceMode: options.traceMode,
      fuzzSteps: options.fuzzSteps,
      command: process.argv.slice(1).join(' '),
      durationMs: Math.round(nowMs() - startMs),
    },
    summary: {
      totalRuns,
      winRate: totalRuns ? round4(totalWins / totalRuns) : 0,
      failReasons: totalFailReasons,
      invariantViolations: allInvariantViolations.length,
      levelsCount: levelReports.length,
    },
    levels: levelReports,
    curves: { anomalies, hardest, easiest, gradeDistribution },
    ruleChecks: {
      staticValidation: {
        passed: validation.errors.length === 0,
        errors: validation.errors,
        summary: validation.stats,
      },
      invariants: { violations: allInvariantViolations, count: allInvariantViolations.length },
      illegalOps,
      ...(fuzzReport ? { fuzz: fuzzReport } : {}),
      probes,
      findings,
    },
  };
  // 把 trace 原始数据暂挂到 report 外部返回（writeReport 时写出）
  TRACE_BUFFER.set(report, traces);
  return report;
}

const TRACE_BUFFER = new WeakMap<PlaytestReport, Array<{ levelId: number; policy: PolicyName; seed: number; result: RunResult }>>();

// ===========================================================================
// 报告输出
// ===========================================================================
function csvCell(v: any): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function fmtPct(v: number | undefined): string {
  if (v === undefined || v === null || !isFinite(v)) return '';
  return (v * 100).toFixed(1) + '%';
}

export function renderMarkdown(report: PlaytestReport): string {
  const lines: string[] = [];
  const meta = report.meta;
  const sum = report.summary;
  lines.push('# 玩法自动测试与难度报告');
  lines.push('');
  lines.push('## 1. 概览');
  lines.push('');
  lines.push(`- 测试时间：${meta.generatedAt}`);
  lines.push(`- 基础随机种子：${meta.seed}；每关每策略仿真次数：${meta.runsPerLevel}；关卡数：${report.levels.length}；总运行次数：${sum.totalRuns}；脚本耗时：${(meta.durationMs / 1000).toFixed(2)}s`);
  lines.push(`- 策略：${meta.policies.map((p) => `\`${p}\`(${POLICY_DESCRIPTIONS[p]})`).join('；')}`);
  lines.push(`- 解锁时机：${meta.unlockMode}；车库出车：阶段 0 修复后同车库前车停在出车点会阻挡下一辆（bot 仍保留逐辆安全出车保护）`);
  lines.push(`- 总体胜率：${fmtPct(sum.winRate)}；失败原因分布：${Object.keys(sum.failReasons).length ? Object.entries(sum.failReasons).map(([k, v]) => `${k}:${v}`).join('，') : '无'}`);
  lines.push(`- 不变量违例：${sum.invariantViolations} 条`);
  lines.push('');
  lines.push('## 2. 规则体检结论');
  lines.push('');
  const rc = report.ruleChecks;
  lines.push(`### 2.1 静态关卡校验`);
  lines.push(`- 结果：${rc.staticValidation.passed ? '通过' : '失败'}（${rc.staticValidation.errors.length} 项错误）`);
  if (rc.staticValidation.errors.length) {
    for (const e of rc.staticValidation.errors.slice(0, 20)) lines.push(`  - ${e}`);
  }
  const st: any = rc.staticValidation.summary;
  lines.push(`- 统计：关卡 ${st.levelCount}，自由车 ${st.freeCars}，车库 ${st.garages}，车库车 ${st.garageCars}，总车 ${st.totalCars}`);
  lines.push('');
  lines.push(`### 2.2 运行时不变量`);
  lines.push(`- 违例总数：${rc.invariants.count}（${rc.invariants.count === 0 ? '全部关卡/动作/策略下规则状态自洽' : '详见 report.json / traces'}）`);
  if (rc.invariants.count > 0) {
    for (const v of rc.invariants.violations.slice(0, 20)) {
      lines.push(`  - L${v.levelId} seed=${v.seed} ${v.policy} step=${v.step}: ${v.message}`);
    }
  }
  lines.push('');
  lines.push(`### 2.3 非法操作 / 边界行为探测`);
  lines.push(`- 共执行 ${rc.illegalOps.checks} 项断言检查，失败 ${rc.illegalOps.failures.length} 项`);
  for (const f of rc.illegalOps.failures.slice(0, 20)) lines.push(`  - ${f}`);
  lines.push('');
  if (rc.fuzz) {
    lines.push(`### 2.4 随机 fuzz`);
    lines.push(
      `- 关卡 ${rc.fuzz.levels} 个 × 每关 ${rc.fuzz.stepsPerLevel} 步；不变量违例 ${rc.fuzz.violations} 条；异常 ${rc.fuzz.errors.length} 条`
    );
    for (const e of rc.fuzz.errors.slice(0, 10)) lines.push(`  - ${e}`);
    lines.push('');
  }
  lines.push(`### 2.${rc.fuzz ? 5 : 4} 规则/体验可疑点（证据）`);
  lines.push('');
  for (const f of rc.findings) lines.push(`- ${f}`);
  lines.push('');
  lines.push('## 3. 每关难度表');
  lines.push('');
  lines.push('| 关卡 | 车数(自由+车库) | 车库数 | free胜率 | standard胜率 | tools胜率 | full胜率 | standard均步 | 标准等级 | 难度分 | 主要失败原因 | 解锁/道具使用 |');
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|:---:|---:|---|---|');
  for (const lr of report.levels) {
    const p = lr.policies;
    const freeW = fmtPct(p.free?.winRate);
    const stdW = fmtPct(p.standard?.winRate);
    const toolsW = fmtPct(p.tools?.winRate);
    const fullW = fmtPct(p.full?.winRate);
    const std = p.standard;
    const failMain = std && Object.keys(std.failReasons).length
      ? Object.entries(std.failReasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ')
      : '';
    const usageParts: string[] = [];
    if (std) {
      if (std.avgUnlockShare > 0 || std.avgUnlockAd > 0) usageParts.push(`standard解锁 share=${std.avgUnlockShare}/ad=${std.avgUnlockAd}`);
    }
    if (p.tools) usageParts.push(`tools刷新=${p.tools.avgRefresh}/排序=${p.tools.avgSort}`);
    if (p.full) usageParts.push(`full刷新=${p.full.avgRefresh}/排序=${p.full.avgSort}/直升机=${p.full.avgHelicopter}/复活=${p.full.avgRevive}`);
    lines.push(
      `| ${lr.levelId} | ${lr.stats.totalCars}(${lr.stats.freeCars}+${lr.stats.garageCars}) | ${lr.stats.garages} | ${freeW} | ${stdW} | ${toolsW} | ${fullW} | ${std ? std.avgSteps : ''} | ${lr.difficulty.grade} | ${lr.difficulty.score ?? ''} | ${failMain} | ${usageParts.join('；')} |`
    );
  }
  lines.push('');
  lines.push('## 4. 难度曲线分析');
  lines.push('');
  lines.push('### 4.1 断崖/突变');
  if (report.curves.anomalies.length === 0) lines.push('- 无');
  else {
    for (const a of report.curves.anomalies) lines.push(`- L${a.fromLevel}→L${a.toLevel}：${a.types.join('、')}（${a.details.join('；')}）`);
  }
  lines.push('');
  lines.push('### 4.2 最难 Top 10');
  lines.push('');
  lines.push('| 排名 | 关卡 | 等级 | 难度分 | standard胜率 | standard均步 |');
  lines.push('|---:|---:|:---:|---:|---:|---:|');
  report.curves.hardest.forEach((h, i) =>
    lines.push(`| ${i + 1} | ${h.levelId} | ${h.grade} | ${h.score} | ${fmtPct(h.winRateStandard)} | ${h.avgStepsStandard} |`)
  );
  lines.push('');
  lines.push('### 4.3 最简单 Top 10');
  lines.push('');
  lines.push('| 排名 | 关卡 | 等级 | 难度分 | standard胜率 | standard均步 |');
  lines.push('|---:|---:|:---:|---:|---:|---:|');
  report.curves.easiest.forEach((h, i) =>
    lines.push(`| ${i + 1} | ${h.levelId} | ${h.grade} | ${h.score} | ${fmtPct(h.winRateStandard)} | ${h.avgStepsStandard} |`)
  );
  lines.push('');
  lines.push(`### 4.4 等级分布`);
  lines.push(
    `- ${Object.entries(report.curves.gradeDistribution)
      .map(([g, n]) => `${g}: ${n}`)
      .join('，')}`
  );
  lines.push('');
  lines.push('## 5. 建议清单（按优先级）');
  lines.push('');
  lines.push('1. **规则修复（需用户确认后另开施工）**：优先核查上文「车库同点叠车」与「复活只重排不改车/车位」；若确认叠车，建议限制同一车库在已有本车库 board/dispensing 车时不继续出车，或出车后把前车位置/状态隔离。');
  lines.push('2. **道具体验**：核对刷新/排序空放是否仍会消耗广告；若会，建议 UI 侧在 changes=0 或队列无变化时提示“本次无效/不消耗”或自动退还。');
  lines.push('3. **关卡难度调整**：先看 §4.1 车辆数/步数断崖与 §4.2 最难 Top10 的 standard 失败原因；对 standard 低胜率关卡先人工看 trace 判断是 bot 局限还是关卡本身过难，再调车数/颜色/阻挡布局。');
  lines.push('4. **bot 策略校准**：bot 为启发式（优先队首匹配、优先能立刻填满的车、按需解锁、逐辆安全出车、full 用直升机/复活），不代表最优解；若某关 standard 全败但玩家可能可过，请人工试玩或后续加 beam search 校准。');
  lines.push('5. **多关复测**：固定 seed 可复现，调关/调策略后重跑对比 `difficulty.csv`。');
  lines.push('');
  lines.push('## 6. 复现方式');
  lines.push('');
  lines.push('```bash');
  lines.push('cd "' + PROJECT_ROOT + '"');
  lines.push(`node --import ./Test/register.mjs tools/playtest.ts --levels ${meta.levels.length ? meta.levels[0] + '-' + meta.levels[meta.levels.length - 1] : '1-100'} --policies ${meta.policies.join(',')} --runs ${meta.runsPerLevel} --seed ${meta.seed} --out reports/playtest`);
  lines.push('```');
  lines.push(`- 本次命令：\`${meta.command}\``);
  lines.push(`- trace 路径：\`reports/playtest/traces/level-XXX-{policy}-seedN.json\`（失败样例动作序列 + 每步盘面摘要）`);
  lines.push('');
  return lines.join('\n');
}

export function renderCsv(report: PlaytestReport): string {
  const rows: string[] = [];
  rows.push(
    ['关卡', '车数(自由+车库)', '车库数', 'free胜率', 'standard胜率', 'tools胜率', 'full胜率', 'standard均步', '标准等级', '难度分', '主要失败原因', '解锁/道具使用']
      .map(csvCell)
      .join(',')
  );
  for (const lr of report.levels) {
    const p = lr.policies;
    const std = p.standard;
    const failMain =
      std && Object.keys(std.failReasons).length
        ? Object.entries(std.failReasons)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `${k}:${v}`)
            .join(' ')
        : '';
    const usageParts: string[] = [];
    if (std) usageParts.push(`std解锁share=${std.avgUnlockShare}/ad=${std.avgUnlockAd}`);
    if (p.tools) usageParts.push(`tools刷新=${p.tools.avgRefresh}/排序=${p.tools.avgSort}`);
    if (p.full) usageParts.push(`full刷新=${p.full.avgRefresh}/排序=${p.full.avgSort}/直升机=${p.full.avgHelicopter}/复活=${p.full.avgRevive}`);
    rows.push(
      [
        lr.levelId,
        `${lr.stats.totalCars}(自由${lr.stats.freeCars}+车库${lr.stats.garageCars})`,
        lr.stats.garages,
        fmtPct(p.free?.winRate),
        fmtPct(p.standard?.winRate),
        fmtPct(p.tools?.winRate),
        fmtPct(p.full?.winRate),
        std ? std.avgSteps : '',
        lr.difficulty.grade,
        lr.difficulty.score ?? '',
        failMain,
        usageParts.join('；'),
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return rows.join('\n') + '\n';
}

export function writeReport(report: PlaytestReport, outDir: string): { outDir: string; files: string[] } {
  const dir = path.isAbsolute(outDir) ? outDir : path.resolve(PROJECT_ROOT, outDir);
  fs.mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  const jsonPath = path.join(dir, 'report.json');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  files.push(jsonPath);
  const mdPath = path.join(dir, 'report.md');
  fs.writeFileSync(mdPath, renderMarkdown(report));
  files.push(mdPath);
  const csvPath = path.join(dir, 'difficulty.csv');
  fs.writeFileSync(csvPath, renderCsv(report));
  files.push(csvPath);

  const traces = TRACE_BUFFER.get(report) || [];
  if (traces.length > 0) {
    const tdir = path.join(dir, 'traces');
    fs.mkdirSync(tdir, { recursive: true });
    for (const t of traces) {
      const file = path.join(
        tdir,
        `level-${String(t.levelId).padStart(3, '0')}-${t.policy}-seed${t.seed}.json`
      );
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            levelId: t.levelId,
            policy: t.policy,
            seed: t.seed,
            result: t.result.result,
            failReason: t.result.failReason,
            failDetail: t.result.failDetail,
            steps: t.result.steps,
            moves: t.result.moves,
            rolesBoarded: t.result.rolesBoarded,
            totalRoles: t.result.totalRoles,
            carsExited: t.result.carsExited,
            totalCars: t.result.totalCars,
            tools: t.result.toolUses,
            unlocks: t.result.unlocks,
            actions: t.result.actions || [],
            finalSnapshot: t.result.finalSnapshot,
          },
          null,
          2
        )
      );
      files.push(file);
    }
  }
  return { outDir: dir, files };
}

// ===========================================================================
// 主入口
// ===========================================================================
export function runCli(argv: string[]): number {
  let opts: CliOptions;
  try {
    opts = parseCliArgs(argv);
  } catch (e: any) {
    process.stderr.write(`参数错误: ${e && e.message ? e.message : String(e)}\n`);
    return 2;
  }
  let levelIds: number[];
  try {
    levelIds = parseLevelsArg(opts.levelsSpec, 100);
  } catch (e: any) {
    process.stderr.write(`参数错误: ${e && e.message ? e.message : String(e)}\n`);
    return 2;
  }
  let validation: StaticValidationResult;
  try {
    validation = loadLevels();
  } catch (e: any) {
    process.stderr.write(`读取关卡失败: ${e && e.message ? e.message : String(e)}\n`);
    return 2;
  }
  if (validation.errors.length > 0) {
    process.stderr.write(`levels.json 校验失败（${validation.errors.length} 项）:\n`);
    for (const e of validation.errors.slice(0, 20)) process.stderr.write(` - ${e}\n`);
    return 2;
  }
  const report = buildPlaytestReport({ ...opts, levelIds, levelData: validation });
  if (!opts.noReport) {
    const out = writeReport(report, opts.outDir);
    process.stdout.write(`报告已写入: ${out.outDir}（${out.files.length} 个文件）\n`);
  }
  process.stdout.write(
    `完成：关卡 ${report.levels.length}，运行 ${report.summary.totalRuns} 局，总体胜率 ${(report.summary.winRate * 100).toFixed(1)}%，不变量违例 ${report.summary.invariantViolations}，耗时 ${(report.meta.durationMs / 1000).toFixed(2)}s\n`
  );
  const fuzzViol = report.ruleChecks.fuzz ? report.ruleChecks.fuzz.violations : 0;
  const hasViolation =
    report.summary.invariantViolations > 0 ||
    fuzzViol > 0 ||
    report.ruleChecks.illegalOps.failures.length > 0 ||
    !report.ruleChecks.staticValidation.passed;
  if (opts.strict && hasViolation) {
    process.stderr.write('严格模式：发现规则不变量/非法操作违例，退出码 1\n');
    return 1;
  }
  return 0;
}

const isMain = (() => {
  try {
    const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
    return entry === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isMain) {
  process.exitCode = runCli(process.argv.slice(2));
}

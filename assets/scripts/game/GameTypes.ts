// 游戏数据类型定义（纯 TypeScript，禁止 import 'cc'）

export const CAR_TYPES = ['Sedan', 'Bus', 'Minivan'] as const;
export type CarType = (typeof CAR_TYPES)[number];

export const CAR_COLORS = ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink', 'Purple', 'Brown'] as const;
export type CarColor = (typeof CAR_COLORS)[number];

export interface CarSpec {
  code: number; // 车型编号：Sedan=0, Bus=1, Minivan=2
  seats: number; // 4 / 10 / 6
  halfLen: number; // 1.4 / 2.0 / 1.6
  halfWidth: number; // 0.6
  prefab: string; // 'Sedan' | 'Bus' | 'Minivan'
  colliderSize: { x: number; y: number; z: number };
  colliderCenterZ: number;
}

// 关卡配置（由 levels.json 归一化得到）
export interface CarConfig {
  type: CarType;
  color: CarColor;
  x: number;
  z: number;
  rotY: number;
}

export interface GarageCarConfig {
  type: CarType;
  color: CarColor;
}

export interface GarageConfig {
  x: number;
  z: number;
  rotY: number;
  cars: GarageCarConfig[];
}

export interface LevelConfig {
  levelId: number;
  cars: CarConfig[];
  garages: GarageConfig[];
}

// levels.json 原始文件结构（仅用于校验）
export interface RawLevelFile {
  version: number;
  levelCount: number;
  levels: RawLevel[];
}

export interface RawLevel {
  levelId: number;
  cars: RawCar[];
  garages: RawGarage[];
}

export interface RawCar {
  type: string;
  color: string;
  x: number;
  z: number;
  rotY: number;
}

export interface RawGarage {
  x: number;
  z: number;
  rotY: number;
  cars: RawGarageCar[];
}

export interface RawGarageCar {
  type: string;
  color: string;
}

export type ParkingUnlockType = 'free' | 'share' | 'ad' | 'vip';
export type ParkingSlotState = 'locked' | 'empty' | 'inuse';
export type CarStateName = 'board' | 'garage' | 'dispensing' | 'moving' | 'parked' | 'exiting' | 'gone';

export function isCarType(v: unknown): v is CarType {
  return typeof v === 'string' && (CAR_TYPES as readonly string[]).indexOf(v) >= 0;
}

export function isCarColor(v: unknown): v is CarColor {
  return typeof v === 'string' && (CAR_COLORS as readonly string[]).indexOf(v) >= 0;
}

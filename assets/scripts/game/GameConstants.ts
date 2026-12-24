// 游戏常量（纯 TypeScript，禁止 import 'cc'）
import { ParkingUnlockType } from './GameTypes';

export const MAX_VISIBLE_ROLES = 31; // 角色同屏上限
export const PARKING_COUNT = 8;
export const PARKING_UNLOCK: ParkingUnlockType[] = ['free', 'free', 'free', 'free', 'share', 'ad', 'ad', 'vip'];
export const LEVEL_ORIGIN = { x: 0, z: 15 }; // Scene/Levels 的位置；配置坐标是相对 Levels 的 local
// 道路边界（把场景世界坐标换算到 Levels 局部坐标；x 范围 [-10, 10]，z 范围 [3.02, 31.41] 世界）
export const ROAD_BOUNDS = { minX: -10, maxX: 10, minZ: 3.02 - 15, maxZ: 31.41 - 15 };
export const DEFAULT_LEVEL = 1;
export const MAX_LEVEL = 100;
// 车位停放时的世界 y 与朝向（与车位贴图 60° 旋转的长轴对齐；车头朝向道路）
export const PARKING_GROUND_Y = 0.1;
export const PARKING_ROT_Y = -30;

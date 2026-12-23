// 读取并校验 resources/config/levels.json → 归一化 LevelConfig
import { CarColor, CarConfig, CarType, GarageCarConfig, GarageConfig, isCarColor, isCarType, LevelConfig } from '../game/GameTypes';
import { AssetsManager } from './AssetsManager';

const LEVELS_BUNDLE = 'resources';
const LEVELS_PATH = 'config/levels';

function isFiniteNumber(v: any): v is number {
  return typeof v === 'number' && isFinite(v);
}

export class ConfigLoader {
  private static _levels = new Map<number, LevelConfig>();
  private static _loaded = false;
  private static _version = 0;

  static get isLoaded(): boolean {
    return ConfigLoader._loaded;
  }

  static get levelCount(): number {
    return ConfigLoader._levels.size;
  }

  /** 从 resources:config/levels 加载并归一化全部关卡；整体结构非法时 reject */
  static async loadAll(): Promise<Map<number, LevelConfig>> {
    const data = await AssetsManager.loadJson(LEVELS_BUNDLE, LEVELS_PATH);
    if (!data || typeof data !== 'object' || !Array.isArray(data.levels)) {
      throw new Error('config/levels 数据非法: 缺少 levels 数组');
    }
    const result = new Map<number, LevelConfig>();
    let skipped = 0;
    for (const raw of data.levels) {
      const normalized = ConfigLoader._normalizeLevel(raw);
      if (!normalized) {
        skipped++;
        continue;
      }
      if (result.has(normalized.levelId)) {
        console.warn(`[ConfigLoader] 关卡 levelId 重复，跳过: ${normalized.levelId}`);
        skipped++;
        continue;
      }
      result.set(normalized.levelId, normalized);
    }
    if (data.levels.length > 0 && result.size === 0) {
      throw new Error('config/levels 数据非法: 没有任何合法关卡');
    }
    ConfigLoader._levels = result;
    ConfigLoader._loaded = true;
    ConfigLoader._version++;
    if (skipped > 0) {
      console.warn(`[ConfigLoader] 已跳过 ${skipped} 条非法关卡数据`);
    }
    return ConfigLoader._levels;
  }

  static getLevel(levelId: number): LevelConfig | null {
    if (!ConfigLoader._loaded) return null;
    return ConfigLoader._levels.get(levelId) || null;
  }

  static getAllIds(): number[] {
    return Array.from(ConfigLoader._levels.keys()).sort((a, b) => a - b);
  }

  static get version(): number {
    return ConfigLoader._version;
  }

  /** 测试用：清空已加载数据 */
  static resetForTest(): void {
    ConfigLoader._levels.clear();
    ConfigLoader._loaded = false;
    ConfigLoader._version = 0;
  }

  private static _normalizeLevel(raw: any): LevelConfig | null {
    if (!raw || typeof raw !== 'object') {
      console.warn('[ConfigLoader] 非法关卡：不是对象');
      return null;
    }
    const levelId = raw.levelId;
    if (typeof levelId !== 'number' || !Number.isInteger(levelId) || levelId < 1) {
      console.warn('[ConfigLoader] 非法关卡：levelId 非法', levelId);
      return null;
    }
    if (!Array.isArray(raw.cars) || raw.cars.length === 0) {
      console.warn(`[ConfigLoader] 关卡 ${levelId} 非法：cars 为空`);
      return null;
    }
    if (raw.garages !== undefined && !Array.isArray(raw.garages)) {
      console.warn(`[ConfigLoader] 关卡 ${levelId} 非法：garages 不是数组`);
      return null;
    }
    const cars: CarConfig[] = [];
    for (let i = 0; i < raw.cars.length; i++) {
      const c = raw.cars[i];
      if (
        !c ||
        typeof c !== 'object' ||
        !isCarType(c.type) ||
        !isCarColor(c.color) ||
        !isFiniteNumber(c.x) ||
        !isFiniteNumber(c.z) ||
        !isFiniteNumber(c.rotY)
      ) {
        console.warn(`[ConfigLoader] 关卡 ${levelId} 非法：cars[${i}] 数据非法`);
        return null;
      }
      cars.push({ type: c.type as CarType, color: c.color as CarColor, x: c.x, z: c.z, rotY: c.rotY });
    }
    const garages: GarageConfig[] = [];
    const rawGarages = raw.garages || [];
    for (let i = 0; i < rawGarages.length; i++) {
      const g = rawGarages[i];
      if (
        !g ||
        typeof g !== 'object' ||
        !isFiniteNumber(g.x) ||
        !isFiniteNumber(g.z) ||
        !isFiniteNumber(g.rotY) ||
        !Array.isArray(g.cars) ||
        g.cars.length === 0
      ) {
        console.warn(`[ConfigLoader] 关卡 ${levelId} 非法：garages[${i}] 数据非法`);
        return null;
      }
      const gCars: GarageCarConfig[] = [];
      for (let j = 0; j < g.cars.length; j++) {
        const gc = g.cars[j];
        if (!gc || typeof gc !== 'object' || !isCarType(gc.type) || !isCarColor(gc.color)) {
          console.warn(`[ConfigLoader] 关卡 ${levelId} 非法：garages[${i}].cars[${j}] 数据非法`);
          return null;
        }
        gCars.push({ type: gc.type as CarType, color: gc.color as CarColor });
      }
      garages.push({ x: g.x, z: g.z, rotY: g.rotY, cars: gCars });
    }
    return { levelId, cars, garages };
  }
}

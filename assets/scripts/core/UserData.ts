// 存档单例：关卡进度与设置（bgm / sfx / vibrate）
import { DEFAULT_LEVEL, MAX_LEVEL } from '../game/GameConstants';
import { EventManager } from './EventManager';
import { GameEvent } from './GameEvents';
import { StorageManager } from './StorageManager';

export interface UserSaveData {
  level: number; // 当前可玩关卡（初始 1；过关后变为 clearedLevel + 1）
  bgmOn: boolean; // 默认 true
  sfxOn: boolean; // 默认 true
  vibrate: boolean; // 默认 true
}

function defaultData(): UserSaveData {
  return { level: DEFAULT_LEVEL, bgmOn: true, sfxOn: true, vibrate: true };
}

export class UserData {
  private static _data: UserSaveData = defaultData();
  private static _loaded = false;

  static get data(): UserSaveData {
    if (!UserData._loaded) UserData.load();
    return UserData._data;
  }

  static get isLoaded(): boolean {
    return UserData._loaded;
  }

  static load(): UserSaveData {
    const merged = defaultData();
    const saved = StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null);
    if (saved && typeof saved === 'object') {
      UserData._merge(merged, saved);
    } else {
      // 兼容旧版存档（CarConfigData）——仅首次迁移
      const legacyRaw = StorageManager.getLegacyLocalItem('CarConfigData');
      if (legacyRaw) {
        try {
          const legacy = JSON.parse(legacyRaw);
          const old = legacy && (legacy.CarGameSaveData || legacy);
          if (old && typeof old === 'object') {
            if (typeof old.level === 'number' && isFinite(old.level)) {
              merged.level = UserData._clampLevel(Math.floor(old.level));
            }
            if (typeof legacy.bgmconfig === 'boolean') merged.bgmOn = legacy.bgmconfig;
            if (typeof legacy.sfxconfig === 'boolean') merged.sfxOn = legacy.sfxconfig;
            if (typeof legacy.vibrate === 'boolean') merged.vibrate = legacy.vibrate;
            UserData._data = merged;
            UserData._loaded = true;
            UserData.save();
            return UserData._data;
          }
        } catch (e) {
          console.warn('[UserData] legacy save parse failed:', e);
        }
      }
    }
    UserData._data = merged;
    UserData._loaded = true;
    return UserData._data;
  }

  private static _merge(target: UserSaveData, src: any): void {
    if (typeof src.level === 'number' && isFinite(src.level)) {
      target.level = UserData._clampLevel(Math.floor(src.level));
    }
    if (typeof src.bgmOn === 'boolean') target.bgmOn = src.bgmOn;
    if (typeof src.sfxOn === 'boolean') target.sfxOn = src.sfxOn;
    if (typeof src.vibrate === 'boolean') target.vibrate = src.vibrate;
  }

  private static _clampLevel(level: number): number {
    if (!isFinite(level) || level < 1) return DEFAULT_LEVEL;
    if (level > MAX_LEVEL + 1) return MAX_LEVEL + 1;
    return level;
  }

  static save(): void {
    StorageManager.setJSON(StorageManager.SAVE_KEY, {
      level: UserData._data.level,
      bgmOn: UserData._data.bgmOn,
      sfxOn: UserData._data.sfxOn,
      vibrate: UserData._data.vibrate,
    });
  }

  /** 过关推进：只有通关关卡 >= 当前可玩关卡时才推进（进度只增不减） */
  static completeLevel(clearedLevel: number): void {
    const data = UserData.data;
    if (clearedLevel >= data.level) {
      data.level = UserData._clampLevel(clearedLevel + 1);
    }
    UserData.save();
    EventManager.emit(GameEvent.LEVEL_PROGRESS_CHANGED, { level: data.level });
  }

  static setBgmOn(v: boolean): void {
    UserData.data.bgmOn = !!v;
    UserData.save();
    EventManager.emit(GameEvent.SETTING_CHANGED, { bgmOn: UserData.data.bgmOn });
  }

  static setSfxOn(v: boolean): void {
    UserData.data.sfxOn = !!v;
    UserData.save();
    EventManager.emit(GameEvent.SETTING_CHANGED, { sfxOn: UserData.data.sfxOn });
  }

  static setVibrate(v: boolean): void {
    UserData.data.vibrate = !!v;
    UserData.save();
    EventManager.emit(GameEvent.SETTING_CHANGED, { vibrate: UserData.data.vibrate });
  }

  /** 测试用：清空内存状态（不写存储） */
  static resetForTest(): void {
    UserData._data = defaultData();
    UserData._loaded = false;
  }
}

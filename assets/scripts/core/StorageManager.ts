// 本地存储统一封装：微信 wx.setStorageSync 优先，否则 sys.localStorage
import { sys } from 'cc';

export class StorageManager {
  static readonly PREFIX = 'carcolors_';
  static readonly SAVE_KEY = 'carcolors_save_v1';

  private static _wx(): any {
    const wx = (globalThis as any).wx;
    if (wx && typeof wx.setStorageSync === 'function' && typeof wx.getStorageSync === 'function') {
      return wx;
    }
    return null;
  }

  private static _key(key: string): string {
    return key.startsWith(StorageManager.PREFIX) ? key : StorageManager.PREFIX + key;
  }

  static getItem(key: string): string | null {
    const k = StorageManager._key(key);
    try {
      const wx = StorageManager._wx();
      if (wx) {
        const v = wx.getStorageSync(k);
        if (v === undefined || v === null || v === '') return null;
        return typeof v === 'string' ? v : JSON.stringify(v);
      }
      const v = sys.localStorage.getItem(k);
      return v === undefined || v === null ? null : v;
    } catch (e) {
      console.warn('[StorageManager] getItem failed:', key, e);
      return null;
    }
  }

  static setItem(key: string, value: string): void {
    const k = StorageManager._key(key);
    try {
      const wx = StorageManager._wx();
      if (wx) {
        wx.setStorageSync(k, value);
        return;
      }
      sys.localStorage.setItem(k, value);
    } catch (e) {
      console.warn('[StorageManager] setItem failed:', key, e);
    }
  }

  static removeItem(key: string): void {
    const k = StorageManager._key(key);
    try {
      const wx = StorageManager._wx();
      if (wx) {
        if (typeof wx.removeStorageSync === 'function') wx.removeStorageSync(k);
        return;
      }
      sys.localStorage.removeItem(k);
    } catch (e) {
      console.warn('[StorageManager] removeItem failed:', key, e);
    }
  }

  static getJSON<T>(key: string, fallback: T): T {
    const raw = StorageManager.getItem(key);
    if (raw === null || raw === '') return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch (e) {
      console.warn('[StorageManager] JSON parse failed, fallback to default:', key, e);
      return fallback;
    }
  }

  static setJSON(key: string, value: any): void {
    try {
      StorageManager.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn('[StorageManager] setJSON failed:', key, e);
    }
  }

  /** 读取旧版直接写在 sys.localStorage 下的存档（不带前缀，仅迁移用） */
  static getLegacyLocalItem(key: string): string | null {
    try {
      const v = sys.localStorage.getItem(key);
      return v === undefined || v === null || v === '' ? null : v;
    } catch (e) {
      return null;
    }
  }
}

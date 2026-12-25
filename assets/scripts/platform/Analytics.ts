// 统一埋点入口：平台支持 reportAnalytics 时真实上报，否则/异常回退 AnalyticsMock 日志
import { AnalyticsMock } from './AnalyticsMock';

const MAX_STRING_LEN = 200;

interface ReportSdk {
  reportAnalytics?: (name: string, data?: Record<string, any>) => void;
}

export class Analytics {
  /** 字段规范化：对象转 JSON 字符串、字符串截断，避免平台上报类型错误/超长 */
  static normalizeData(data?: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {};
    if (!data) return out;
    const keys = Object.keys(data);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      let value: any = data[key];
      if (value === undefined) continue;
      if (value === null) {
        out[key] = '';
        continue;
      }
      if (typeof value === 'object') {
        try {
          value = JSON.stringify(value);
        } catch (e) {
          value = String(value);
        }
      }
      if (typeof value === 'string' && value.length > MAX_STRING_LEN) {
        value = value.slice(0, MAX_STRING_LEN);
      }
      out[key] = value;
    }
    return out;
  }

  /** 统一上报入口：平台支持则调平台 API，否则回退 Mock 日志；任何异常不得影响游戏 */
  static track(name: string, data?: Record<string, any>): void {
    if (!name) return;
    const g: any = globalThis as any;
    let sdk: ReportSdk | null = null;
    try {
      if (g && g.wx && typeof g.wx.reportAnalytics === 'function') sdk = g.wx as ReportSdk;
      else if (g && g.tt && typeof g.tt.reportAnalytics === 'function') sdk = g.tt as ReportSdk;
    } catch (e) {
      sdk = null;
    }
    if (sdk && sdk.reportAnalytics) {
      try {
        sdk.reportAnalytics(name, data ? Analytics.normalizeData(data) : {});
        return;
      } catch (e) {
        // 平台上报异常：降级 Mock 日志，不向外抛出
      }
    }
    AnalyticsMock.track(name, data);
  }

  // 既有事件语义
  static trackStartLevel(levelId: number): void {
    Analytics.track('level_start', { level: levelId });
  }

  static trackFinishLevel(levelId: number, result: 'win' | 'fail'): void {
    Analytics.track('level_finish', { level: levelId, result });
  }

  static trackAdClick(scene: string): void {
    Analytics.track('ad_click', { scene });
  }

  // 广告漏斗
  static trackAdRequest(scene: string): void {
    Analytics.track('ad_request', { scene });
  }

  static trackAdShowSuccess(scene: string): void {
    Analytics.track('ad_show_success', { scene });
  }

  static trackAdShowFail(scene: string, reason: string): void {
    Analytics.track('ad_show_fail', { scene, reason });
  }

  static trackAdCloseComplete(scene: string): void {
    Analytics.track('ad_close_complete', { scene });
  }

  static trackAdCloseInterrupt(scene: string): void {
    Analytics.track('ad_close_interrupt', { scene });
  }

  // 分享
  static trackShareRequest(): void {
    Analytics.track('share_request', {});
  }

  static trackShareSuccess(): void {
    Analytics.track('share_success', {});
  }

  static trackShareFail(reason?: string): void {
    Analytics.track('share_fail', reason ? { reason } : {});
  }

  // 业务事件
  static trackParkingUnlock(slot: number, method: 'free' | 'share' | 'ad' | 'vip'): void {
    Analytics.track('parking_unlock', { slot, method });
  }

  static trackItemUse(item: 'refresh' | 'sort' | 'vip'): void {
    Analytics.track('item_use', { item });
  }

  static trackReviveResult(ok: boolean): void {
    Analytics.track('revive_result', { ok: ok ? 1 : 0 });
  }
}

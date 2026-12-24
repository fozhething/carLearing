// 平台能力单例：激励视频广告 / 分享 / 震动（非微信环境走离线 Mock）
import { sys } from 'cc';
import { UserData } from '../core/UserData';

export interface PlatformInitOptions {
  mockMode?: boolean;
}

const REWARDED_AD_UNIT_ID = 'adunit-carcolors-rewarded';

export class PlatformManager {
  private static _instance: PlatformManager | null = null;
  private static _configuredMockMode: boolean | null = null;

  private _mockMode = true;
  private _mockResult = true;
  private _testAd: any = null;
  private _rewardedAd: any = null;
  private _adBound = new WeakSet<object>();
  private _pendingAd: { onSuccess?: () => void; onFail?: (err?: any) => void } | null = null;
  private _vibrateCalls: number[] = [];

  static get instance(): PlatformManager {
    if (!PlatformManager._instance) PlatformManager._instance = new PlatformManager();
    return PlatformManager._instance;
  }

  static get mockModeEnabled(): boolean {
    return PlatformManager.instance.mockMode;
  }

  get mockMode(): boolean {
    return this._mockMode;
  }

  init(options: PlatformInitOptions = {}): void {
    const isWechat = sys.platform === (sys as any).Platform?.WECHAT_GAME;
    this._mockMode = options.mockMode !== undefined ? !!options.mockMode : !isWechat;
    this._pendingAd = null;
    PlatformManager._configuredMockMode = this._mockMode;
  }

  /** 测试用：控制 mock 广告成功/失败 */
  setMockResult(ok: boolean): void {
    this._mockResult = !!ok;
  }

  /** 测试用：注入假的激励视频广告对象 */
  setRewardedVideoAdForTest(ad: any): void {
    this._testAd = ad;
  }

  /**
   * 播放激励视频广告。
   * Mock 模式：直接按 setMockResult 的结果回调。
   * 微信模式：wx.createRewardedVideoAd（缓存复用），onClose 中 isEnded=true 视为成功，否则失败。
   */
  showVideoAd(onSuccess?: () => void, onFail?: (err?: any) => void): void {
    if (this._mockMode) {
      console.log('[PlatformManager:Mock] showVideoAd');
      if (this._mockResult) {
        onSuccess && onSuccess();
      } else {
        onFail && onFail(new Error('mock ad failed'));
      }
      return;
    }

    const wx = (globalThis as any).wx;
    if (!wx || typeof wx.createRewardedVideoAd !== 'function') {
      onFail && onFail(new Error('wx.createRewardedVideoAd unavailable'));
      return;
    }

    let ad: any;
    try {
      ad = this._testAd || this._rewardedAd;
      if (!ad) {
        ad = wx.createRewardedVideoAd({ adUnitId: REWARDED_AD_UNIT_ID });
        this._rewardedAd = ad;
      }
      if (!ad) throw new Error('createRewardedVideoAd returned empty');
    } catch (e) {
      console.warn('[PlatformManager] createRewardedVideoAd failed:', e);
      onFail && onFail(e);
      return;
    }

    this._pendingAd = { onSuccess, onFail };
    if (typeof ad === 'object' && ad !== null && !this._adBound.has(ad)) {
      this._adBound.add(ad);
      if (typeof ad.onClose === 'function') {
        ad.onClose((res: any) => {
          const pending = this._pendingAd;
          this._pendingAd = null;
          if (res && res.isEnded) {
            pending && pending.onSuccess && pending.onSuccess();
          } else {
            pending && pending.onFail && pending.onFail(new Error('ad interrupted'));
          }
        });
      }
      if (typeof ad.onError === 'function') {
        ad.onError((err: any) => {
          const pending = this._pendingAd;
          this._pendingAd = null;
          pending && pending.onFail && pending.onFail(err);
        });
      }
    }

    const failOnce = (err?: any) => {
      const pending = this._pendingAd;
      this._pendingAd = null;
      pending && pending.onFail && pending.onFail(err);
    };

    if (typeof ad.show !== 'function') {
      failOnce(new Error('ad.show unavailable'));
      return;
    }

    try {
      const ret = ad.show();
      if (ret && typeof ret.catch === 'function') {
        ret.catch((e: any) => {
          // 展示失败：回调失败并尝试重新 load，便于下次播放
          failOnce(e);
          try {
            if (typeof ad.load === 'function') {
              const lp = ad.load();
              if (lp && typeof lp.catch === 'function') lp.catch(() => {});
            }
          } catch (_) {
            /* ignore */
          }
        });
      }
    } catch (e) {
      failOnce(e);
    }
  }

  /** 分享：Mock 直接成功；微信调用 wx.shareAppMessage */
  shareGame(onSuccess?: () => void, onFail?: (err?: any) => void): void {
    if (this._mockMode) {
      console.log('[PlatformManager:Mock] shareGame');
      onSuccess && onSuccess();
      return;
    }
    const wx = (globalThis as any).wx;
    if (!wx || typeof wx.shareAppMessage !== 'function') {
      onFail && onFail(new Error('wx.shareAppMessage unavailable'));
      return;
    }
    try {
      wx.shareAppMessage({ title: '车子消消乐', query: '' });
      onSuccess && onSuccess();
    } catch (e) {
      onFail && onFail(e);
    }
  }

  /** 震动：受 UserData.data.vibrate 过滤；Mock 模式不操作系统能力 */
  startVibrate(ms = 15): void {
    this._vibrateCalls.push(ms);
    if (!UserData.data.vibrate) return;
    if (this._mockMode) return;
    const wx = (globalThis as any).wx;
    if (wx && typeof wx.vibrateShort === 'function') {
      try {
        wx.vibrateShort({ type: 'medium' });
      } catch (e) {
        /* ignore */
      }
    }
  }

  /** 读取设备性能等级（微信 wx / 抖音 tt 的 getSystemInfoSync().benchmarkLevel）；取不到返回 null */
  getBenchmarkLevel(): number | null {
    const g: any = globalThis as any;
    const read = (sdk: any): number | null => {
      if (!sdk || typeof sdk.getSystemInfoSync !== 'function') return null;
      try {
        const info = sdk.getSystemInfoSync();
        if (info && typeof info.benchmarkLevel === 'number' && isFinite(info.benchmarkLevel)) {
          return info.benchmarkLevel;
        }
      } catch (e) {
        /* ignore */
      }
      return null;
    };
    const wxLevel = read(g ? g.wx : null);
    if (wxLevel !== null) return wxLevel;
    const ttLevel = read(g ? g.tt : null);
    if (ttLevel !== null) return ttLevel;
    return null;
  }

  /** 测试用：返回 startVibrate 被调用的时长记录（用于验证过滤前的调用次数） */
  get vibrateCalls(): number[] {
    return this._vibrateCalls.slice();
  }

  /** 测试用：重置单例状态 */
  static resetForTest(): void {
    PlatformManager._instance = null;
    PlatformManager._configuredMockMode = null;
  }
}

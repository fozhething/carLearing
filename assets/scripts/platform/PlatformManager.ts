// 平台能力单例：微信 wx / 抖音 tt 的激励视频广告 / 分享 / 震动 / 性能等级（无 SDK 或显式 mock 时走离线 Mock）
import { UserData } from '../core/UserData';
import { Analytics } from './Analytics';
import { AD_UNIT_IDS, SHARE_CONFIG, isPlaceholderAdUnitId } from './PlatformConfig';

export type MiniSdkKind = 'wechat' | 'douyin' | 'none';

export interface PlatformInitOptions {
  mockMode?: boolean;
}

interface MiniSdkLike {
  createRewardedVideoAd?: (opts: { adUnitId: string }) => any;
  shareAppMessage?: (opts: any) => void;
  vibrateShort?: (opts?: any) => void;
  getSystemInfoSync?: () => any;
  reportAnalytics?: (name: string, data?: any) => void;
}

interface PendingAd {
  scene: string;
  onSuccess?: () => void;
  onFail?: (err?: any) => void;
}

export class PlatformManager {
  private static _instance: PlatformManager | null = null;
  private static _configuredMockMode: boolean | null = null;

  private _mockMode = true;
  private _mockResult = true;
  private _platformKind: MiniSdkKind = 'none';
  private _sdk: MiniSdkLike | null = null;
  private _testAd: any = null;
  private _rewardedAd: any = null;
  private _adBound = new WeakSet<object>();
  private _pendingAd: PendingAd | null = null;
  private _showToken = 0;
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

  get platformKind(): MiniSdkKind {
    return this._platformKind;
  }

  init(options: PlatformInitOptions = {}): void {
    const g: any = globalThis as any;
    const wx = g ? g.wx : null;
    const tt = g ? g.tt : null;
    if (wx && typeof wx.createRewardedVideoAd === 'function') {
      this._platformKind = 'wechat';
      this._sdk = wx as MiniSdkLike;
    } else if (tt && typeof tt.createRewardedVideoAd === 'function') {
      this._platformKind = 'douyin';
      this._sdk = tt as MiniSdkLike;
    } else {
      this._platformKind = 'none';
      this._sdk = null;
    }
    // 显式 mockMode 优先；否则只有无 wx/tt SDK 时才走 Mock
    this._mockMode = options.mockMode !== undefined ? !!options.mockMode : this._platformKind === 'none';
    this._pendingAd = null;
    this._showToken++;
    this._rewardedAd = null;
    this._adBound = new WeakSet<object>();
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
   * 播放激励视频广告（支持微信 wx / 抖音 tt；mock 模式按 setMockResult 立即回调）。
   * onSuccess 仅在完整观看后触发；中断/失败/未配置广告位均不发放奖励。
   */
  showVideoAd(
    onSuccess?: () => void,
    onFail?: (err?: any) => void,
    options?: { scene?: string }
  ): void {
    const scene = options && options.scene ? options.scene : 'unknown';
    if (this._mockMode) {
      // 保持现有测试/日志兼容：Mock 日志仍为第一行
      console.log('[PlatformManager:Mock] showVideoAd');
      Analytics.trackAdRequest(scene);
      if (this._mockResult) {
        Analytics.trackAdShowSuccess(scene);
        Analytics.trackAdCloseComplete(scene);
        onSuccess && onSuccess();
      } else {
        Analytics.trackAdShowFail(scene, 'error');
        onFail && onFail(new Error('mock ad failed'));
      }
      return;
    }

    Analytics.trackAdRequest(scene);
    if (this._pendingAd) {
      console.warn('[PlatformManager] showVideoAd already pending');
      Analytics.trackAdShowFail(scene, 'error');
      onFail && onFail(new Error('ad already pending'));
      return;
    }

    const kind = this._platformKind;
    const sdk = this._sdk;
    if (kind === 'none' || !sdk || typeof sdk.createRewardedVideoAd !== 'function') {
      console.warn('[PlatformManager] rewarded video ad SDK unavailable');
      Analytics.trackAdShowFail(scene, 'unavailable');
      onFail && onFail(new Error('rewarded video SDK unavailable'));
      return;
    }

    const adUnitId = AD_UNIT_IDS[kind];
    if (isPlaceholderAdUnitId(adUnitId)) {
      console.warn(`[PlatformManager] 激励视频广告位 ID 未配置（${kind}），请在 PlatformConfig.AD_UNIT_IDS 填写`);
      Analytics.trackAdShowFail(scene, 'unavailable');
      onFail && onFail(new Error('ad unit id not configured'));
      return;
    }

    let ad: any;
    try {
      ad = this._testAd || this._rewardedAd;
      if (!ad) {
        ad = sdk.createRewardedVideoAd({ adUnitId });
        this._rewardedAd = ad;
      }
      if (!ad) throw new Error('createRewardedVideoAd returned empty');
    } catch (e) {
      console.warn('[PlatformManager] createRewardedVideoAd failed:', e);
      Analytics.trackAdShowFail(scene, 'unavailable');
      onFail && onFail(e);
      return;
    }

    const pending: PendingAd = { scene, onSuccess, onFail };
    this._pendingAd = pending;
    const token = ++this._showToken;
    let successTracked = false;

    const trackShowSuccess = (): void => {
      if (successTracked) return;
      successTracked = true;
      Analytics.trackAdShowSuccess(scene);
    };

    const failPending = (reason: string, err?: any): void => {
      if (this._pendingAd !== pending) return;
      this._pendingAd = null;
      this._showToken++;
      Analytics.trackAdShowFail(scene, reason);
      pending.onFail && pending.onFail(err);
    };

    if (typeof ad === 'object' && ad !== null && !this._adBound.has(ad)) {
      this._adBound.add(ad);
      if (typeof ad.onClose === 'function') {
        ad.onClose((res: any) => {
          const p = this._pendingAd;
          if (!p) return;
          this._pendingAd = null;
          this._showToken++;
          if (res && res.isEnded) {
            Analytics.trackAdCloseComplete(p.scene);
            p.onSuccess && p.onSuccess();
          } else {
            Analytics.trackAdCloseInterrupt(p.scene);
            p.onFail && p.onFail(new Error('ad interrupted'));
          }
        });
      }
      if (typeof ad.onError === 'function') {
        ad.onError((err: any) => {
          const p = this._pendingAd;
          if (!p) return;
          this._pendingAd = null;
          this._showToken++;
          Analytics.trackAdShowFail(p.scene, 'error');
          p.onFail && p.onFail(err);
        });
      }
    }

    if (typeof ad.show !== 'function') {
      failPending('unavailable', new Error('ad.show unavailable'));
      return;
    }

    let retried = false;
    const attemptShow = (): void => {
      if (this._pendingAd !== pending) return;
      const onOk = (): void => {
        if (this._pendingAd !== pending || token !== this._showToken) return;
        trackShowSuccess();
      };
      const onErr = (err: any): void => {
        if (this._pendingAd !== pending) return;
        if (retried) {
          failPending('error', err);
          return;
        }
        retried = true;
        const retryShow = (): void => {
          if (this._pendingAd !== pending) return;
          if (typeof ad.show !== 'function') {
            failPending('unavailable', new Error('ad.show unavailable'));
            return;
          }
          try {
            const ret2 = ad.show();
            if (ret2 && typeof ret2.then === 'function') {
              ret2.then(
                () => onOk(),
                (e2: any) => failPending('error', e2)
              );
            } else {
              onOk();
            }
          } catch (e2) {
            failPending('error', e2);
          }
        };
        if (typeof ad.load !== 'function') {
          failPending('error', err);
          return;
        }
        try {
          const lp = ad.load();
          if (lp && typeof lp.then === 'function') {
            lp.then(
              () => retryShow(),
              (e2: any) => failPending('error', e2)
            );
          } else {
            retryShow();
          }
        } catch (e2) {
          failPending('error', e2);
        }
      };
      try {
        const ret = ad.show();
        if (ret && typeof ret.then === 'function') {
          ret.then(
            () => onOk(),
            (e: any) => onErr(e)
          );
        } else {
          onOk();
        }
      } catch (e) {
        onErr(e);
      }
    };
    attemptShow();
  }

  /** 分享：Mock 直接成功；微信/抖音调用对应 SDK 的 shareAppMessage */
  shareGame(onSuccess?: () => void, onFail?: (err?: any) => void): void {
    Analytics.trackShareRequest();
    if (this._mockMode) {
      console.log('[PlatformManager:Mock] shareGame');
      Analytics.trackShareSuccess();
      onSuccess && onSuccess();
      return;
    }
    const sdk = this._sdk;
    if (!sdk || typeof sdk.shareAppMessage !== 'function') {
      console.warn(`[PlatformManager] ${this._platformKind}.shareAppMessage unavailable`);
      Analytics.trackShareFail('unavailable');
      onFail && onFail(new Error(`${this._platformKind}.shareAppMessage unavailable`));
      return;
    }
    try {
      sdk.shareAppMessage({ title: SHARE_CONFIG.title, query: SHARE_CONFIG.query });
      Analytics.trackShareSuccess();
      onSuccess && onSuccess();
    } catch (e) {
      Analytics.trackShareFail('error');
      onFail && onFail(e);
    }
  }

  /** 震动：受 UserData.data.vibrate 过滤；微信传 {type:'medium'}，抖音不传参数；Mock 不操作系统能力 */
  startVibrate(ms = 15): void {
    this._vibrateCalls.push(ms);
    if (!UserData.data.vibrate) return;
    if (this._mockMode) return;
    const sdk = this._sdk;
    if (!sdk || typeof sdk.vibrateShort !== 'function') return;
    try {
      if (this._platformKind === 'wechat') sdk.vibrateShort({ type: 'medium' });
      else sdk.vibrateShort();
    } catch (e) {
      /* ignore */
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

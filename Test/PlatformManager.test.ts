// PlatformManager：Mock 广告成功/失败、分享、震动过滤、微信假对象分支
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sys } from 'cc';
import { AD_UNIT_IDS } from '../assets/scripts/platform/PlatformConfig';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { UserData } from '../assets/scripts/core/UserData';
import { resetMock, captureLog, flushPromises } from './helpers';

const originalPlatform = (sys as any).platform;
const ORIG_WECHAT_AD = AD_UNIT_IDS.wechat;
const ORIG_DOUYIN_AD = AD_UNIT_IDS.douyin;
let origWarn: any;
let logCap: ReturnType<typeof captureLog>;

function setPlatform(p: string) {
  (sys as any).platform = p;
}

beforeEach(() => {
  resetMock();
  UserData.resetForTest();
  UserData.load();
  PlatformManager.resetForTest();
  setPlatform('DESKTOP');
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  AD_UNIT_IDS.wechat = 'test-wechat-rewarded-ad';
  AD_UNIT_IDS.douyin = 'test-douyin-rewarded-ad';
  origWarn = console.warn;
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
  setPlatform(originalPlatform);
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  AD_UNIT_IDS.wechat = ORIG_WECHAT_AD;
  AD_UNIT_IDS.douyin = ORIG_DOUYIN_AD;
  PlatformManager.resetForTest();
});

test('getBenchmarkLevel：wx/tt getSystemInfoSync().benchmarkLevel；缺失/异常返回 null', () => {
  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.getBenchmarkLevel(), null, '无 wx/tt 时返回 null');

  (globalThis as any).wx = {
    getSystemInfoSync() {
      return { benchmarkLevel: 5 };
    },
  };
  assert.equal(pm.getBenchmarkLevel(), 5);

  // wx 取不到时回落 tt（抖音）
  (globalThis as any).wx = { getSystemInfoSync: () => ({}) };
  (globalThis as any).tt = {
    getSystemInfoSync() {
      return { benchmarkLevel: 20 };
    },
  };
  assert.equal(pm.getBenchmarkLevel(), 20);

  // 抛异常安全返回 null
  (globalThis as any).wx = {
    getSystemInfoSync() {
      throw new Error('not supported');
    },
  };
  (globalThis as any).tt = {
    getSystemInfoSync() {
      throw new Error('not supported');
    },
  };
  assert.equal(pm.getBenchmarkLevel(), null);
});

test('init：无 wx/tt SDK 默认 Mock；wx 提供 createRewardedVideoAd 时关闭 Mock；显式 mockMode 优先', () => {
  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.mockMode, true);
  assert.equal(pm.platformKind, 'none');

  // 仅 sys.platform=WECHAT_GAME 但无 wx SDK 时仍应走 Mock
  setPlatform('WECHAT_GAME');
  PlatformManager.resetForTest();
  const pm2 = PlatformManager.instance;
  pm2.init();
  assert.equal(pm2.mockMode, true);
  assert.equal(pm2.platformKind, 'none');

  (globalThis as any).wx = {
    createRewardedVideoAd() {
      return {};
    },
  };
  PlatformManager.resetForTest();
  const pm3 = PlatformManager.instance;
  pm3.init();
  assert.equal(pm3.mockMode, false);
  assert.equal(pm3.platformKind, 'wechat');
  // 显式指定 mockMode 优先
  pm3.init({ mockMode: true });
  assert.equal(pm3.mockMode, true);
});

test('Mock 激励视频：默认成功，输出 [PlatformManager:Mock] showVideoAd', () => {
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++);
  assert.equal(ok, 1);
  assert.equal(fail, 0);
  assert.equal(logCap.lines[0], '[PlatformManager:Mock] showVideoAd');
});

test('Mock 激励视频：setMockResult(false) 时回调失败', () => {
  const pm = PlatformManager.instance;
  pm.init();
  pm.setMockResult(false);
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++);
  assert.equal(ok, 0);
  assert.equal(fail, 1);

  pm.setMockResult(true);
  pm.showVideoAd(() => ok++, () => fail++);
  assert.equal(ok, 1);
  assert.equal(fail, 1);
});

test('Mock 分享：直接成功并输出日志', () => {
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.shareGame(() => ok++, () => fail++);
  assert.equal(ok, 1);
  assert.equal(fail, 0);
  assert.ok(logCap.lines.some((l) => l === '[PlatformManager:Mock] shareGame'));
});

test('Mock 模式下 startVibrate 不调用任何平台能力、不抛异常', () => {
  const pm = PlatformManager.instance;
  pm.init();
  assert.doesNotThrow(() => pm.startVibrate(20));
  assert.equal(pm.vibrateCalls.length, 1);
});

test('微信激励视频：createRewardedVideoAd 缓存复用，onClose isEnded=true 成功', () => {
  setPlatform('WECHAT_GAME');
  let closeCb: any = null;
  let created = 0;
  let showCalls = 0;
  const fakeAd = {
    onClose(cb: any) { closeCb = cb; },
    show() { showCalls++; return Promise.resolve(); },
    load() { return Promise.resolve(); },
  };
  (globalThis as any).wx = { createRewardedVideoAd() { created++; return fakeAd; } };

  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.mockMode, false);

  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++);
  assert.equal(created, 1);
  assert.equal(showCalls, 1);
  assert.equal(typeof closeCb, 'function');

  closeCb({ isEnded: true });
  assert.equal(ok, 1);
  assert.equal(fail, 0);

  // 第二次复用同一个 ad 实例
  pm.showVideoAd(() => ok++, () => fail++);
  assert.equal(created, 1);
  assert.equal(showCalls, 2);
  closeCb({ isEnded: true });
  assert.equal(ok, 2);
});

test('微信激励视频：onClose isEnded=false 视为中断 → onFail', () => {
  setPlatform('WECHAT_GAME');
  let closeCb: any = null;
  (globalThis as any).wx = {
    createRewardedVideoAd() {
      return {
        onClose(cb: any) { closeCb = cb; },
        show() { return Promise.resolve(); },
        load() { return Promise.resolve(); },
      };
    },
  };
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++);
  closeCb({ isEnded: false });
  assert.equal(ok, 0);
  assert.equal(fail, 1);
  // 无参数也视为中断
  pm.showVideoAd(() => ok++, () => fail++);
  closeCb(undefined);
  assert.equal(ok, 0);
  assert.equal(fail, 2);
});

test('微信激励视频：show() reject → onFail 并尝试 load() 重新加载', async () => {
  setPlatform('WECHAT_GAME');
  let loadCalls = 0;
  (globalThis as any).wx = {
    createRewardedVideoAd() {
      return {
        onClose() {},
        show() { return Promise.reject(new Error('show failed')); },
        load() { loadCalls++; return Promise.resolve(); },
      };
    },
  };
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++);
  await flushPromises();
  assert.equal(ok, 0);
  assert.equal(fail, 1);
  assert.equal(loadCalls, 1);
});

test('微信激励视频：createRewardedVideoAd 抛异常 → onFail', () => {
  setPlatform('WECHAT_GAME');
  (globalThis as any).wx = {
    createRewardedVideoAd() { throw new Error('sdk broken'); },
  };
  console.warn = () => {};
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++);
  assert.equal(ok, 0);
  assert.equal(fail, 1);
});

test('微信激励视频：缺少 wx 或 API 不存在 → onFail', () => {
  setPlatform('WECHAT_GAME');
  const pm = PlatformManager.instance;
  pm.init({ mockMode: false });
  let fail = 0;
  pm.showVideoAd(() => {}, () => fail++);
  assert.equal(fail, 1);
  (globalThis as any).wx = {};
  pm.showVideoAd(() => {}, () => fail++);
  assert.equal(fail, 2);
});

test('微信分享：调用 wx.shareAppMessage({title,query}) 并回调成功', () => {
  setPlatform('WECHAT_GAME');
  let shared: any = null;
  (globalThis as any).wx = {
    createRewardedVideoAd() { return {}; },
    shareAppMessage(opts: any) { shared = opts; },
  };
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  pm.shareGame(() => ok++);
  assert.equal(ok, 1);
  assert.equal(shared.title, '车子消消乐');
  assert.equal(shared.query, '');
});

test('微信震动：受 UserData.data.vibrate 过滤', () => {
  setPlatform('WECHAT_GAME');
  let vibrated = 0;
  (globalThis as any).wx = { createRewardedVideoAd() { return {}; }, vibrateShort() { vibrated++; } };
  const pm = PlatformManager.instance;
  pm.init();
  UserData.setVibrate(false);
  pm.startVibrate(15);
  assert.equal(vibrated, 0);
  UserData.setVibrate(true);
  pm.startVibrate(15);
  assert.equal(vibrated, 1);
});

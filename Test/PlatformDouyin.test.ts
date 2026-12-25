// PlatformDouyin：抖音 tt 分支（广告、分享、震动、性能等级、占位 ID、重试与异常）
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sys } from 'cc';
import { UserData } from '../assets/scripts/core/UserData';
import { AD_UNIT_IDS } from '../assets/scripts/platform/PlatformConfig';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { captureLog, flushPromises, resetMock } from './helpers';

const originalPlatform = (sys as any).platform;
const ORIG_DOUYIN_AD = AD_UNIT_IDS.douyin;
const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

interface DouyinState {
  created: number;
  adUnitIds: string[];
  showCalls: number;
  loadCalls: number;
  shared: any[];
  vibrated: any[][];
  closeCb: any;
  errorCb: any;
  rejectMode: 'none' | 'once' | 'always';
  benchmarkLevel: number;
}

function setupDouyin(options: { benchmarkLevel?: number } = {}): DouyinState {
  resetMock();
  UserData.resetForTest();
  UserData.load();
  PlatformManager.resetForTest();
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  AD_UNIT_IDS.douyin = 'test-douyin-rewarded-ad';

  const state: DouyinState = {
    created: 0,
    adUnitIds: [],
    showCalls: 0,
    loadCalls: 0,
    shared: [],
    vibrated: [],
    closeCb: null,
    errorCb: null,
    rejectMode: 'none',
    benchmarkLevel: options.benchmarkLevel ?? 18,
  };
  const fakeAd = {
    onClose(cb: any) {
      state.closeCb = cb;
    },
    onError(cb: any) {
      state.errorCb = cb;
    },
    show() {
      state.showCalls++;
      if (state.rejectMode === 'always') return Promise.reject(new Error('show failed'));
      if (state.rejectMode === 'once') {
        state.rejectMode = 'none';
        return Promise.reject(new Error('first show failed'));
      }
      return Promise.resolve();
    },
    load() {
      state.loadCalls++;
      return Promise.resolve();
    },
  };
  const tt: any = {
    createRewardedVideoAd(opts: any) {
      state.created++;
      state.adUnitIds.push(opts && opts.adUnitId);
      return fakeAd;
    },
    shareAppMessage(opts: any) {
      state.shared.push(opts);
    },
    vibrateShort(...args: any[]) {
      state.vibrated.push(args);
    },
    getSystemInfoSync() {
      return { benchmarkLevel: state.benchmarkLevel };
    },
  };
  (globalThis as any).tt = tt;
  (sys as any).platform = 'BYTEDANCE_MINI_GAME';
  return state;
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
  AD_UNIT_IDS.douyin = 'test-douyin-rewarded-ad';
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
  (sys as any).platform = originalPlatform;
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  AD_UNIT_IDS.douyin = ORIG_DOUYIN_AD;
  PlatformManager.resetForTest();
});

// ===========================================================================
test('init + 广告：抖音识别关闭 Mock，调用 tt.createRewardedVideoAd({adUnitId}) 并复用实例；看完成功', async () => {
  const state = setupDouyin();
  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.mockMode, false);
  assert.equal(pm.platformKind, 'douyin');

  let ok = 0;
  let fail = 0;
  pm.showVideoAd(
    () => ok++,
    () => fail++,
    { scene: 'revive' }
  );
  assert.equal(state.created, 1);
  assert.equal(state.adUnitIds[0], AD_UNIT_IDS.douyin);
  assert.equal(state.showCalls, 1);
  assert.equal(typeof state.closeCb, 'function');
  await flushPromises();
  state.closeCb({ isEnded: true });
  assert.equal(ok, 1);
  assert.equal(fail, 0);

  // 第二次复用同一广告实例
  pm.showVideoAd(
    () => ok++,
    () => fail++,
    { scene: 'refresh' }
  );
  assert.equal(state.created, 1, '应复用广告实例');
  assert.equal(state.showCalls, 2);
  state.closeCb({ isEnded: true });
  assert.equal(ok, 2);
  assert.equal(fail, 0);
});

test('抖音广告：onClose isEnded=false / 无参数视为中断，不发放奖励并提示失败', async () => {
  const state = setupDouyin();
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++, { scene: 'vip' });
  state.closeCb({ isEnded: false });
  assert.equal(ok, 0);
  assert.equal(fail, 1);

  pm.showVideoAd(() => ok++, () => fail++, { scene: 'vip' });
  state.closeCb(undefined);
  assert.equal(ok, 0);
  assert.equal(fail, 2);
});

test('抖音广告：show() reject → load() 后自动重试 show 一次；重试成功可正常看完/中断', async () => {
  const state = setupDouyin();
  state.rejectMode = 'once';
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++, { scene: 'unlock5' });
  assert.equal(state.showCalls, 1);
  await flushPromises();
  assert.equal(state.loadCalls, 1, '首次 show 失败应调用 load');
  assert.equal(state.showCalls, 2, 'load 成功后应自动重试 show 一次');
  state.closeCb({ isEnded: true });
  assert.equal(ok, 1);
  assert.equal(fail, 0);
});

test('抖音广告：重试 show 仍失败 → 只回调一次失败并上报 ad_show_fail', async () => {
  const state = setupDouyin();
  state.rejectMode = 'always';
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  logCap.lines.length = 0;
  pm.showVideoAd(() => ok++, () => fail++, { scene: 'sort' });
  await flushPromises();
  await flushPromises();
  assert.equal(ok, 0);
  assert.equal(fail, 1, '失败只能回调一次');
  assert.equal(state.showCalls, 2, '首次 show + 重试 show 各一次');
  assert.equal(state.loadCalls, 1);
  assert.equal(
    logCap.lines.filter((l) => l === '[Analytics:Mock] ad_show_fail {"scene":"sort","reason":"error"}').length,
    1,
    'ad_show_fail 只上报一次'
  );
});

test('抖音广告：onError → 失败回调一次；之后 onClose 不再发放奖励', async () => {
  const state = setupDouyin();
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  pm.showVideoAd(() => ok++, () => fail++, { scene: 'unlock6' });
  await flushPromises();
  state.errorCb(new Error('ad error'));
  assert.equal(ok, 0);
  assert.equal(fail, 1);
  state.closeCb({ isEnded: true });
  assert.equal(ok, 0, '已失败后不应再成功');
  assert.equal(fail, 1);
});

test('抖音广告：同一时间只允许一个待处理广告，第二次调用直接失败且不覆盖第一次', async () => {
  const state = setupDouyin();
  const pm = PlatformManager.instance;
  pm.init();
  let ok1 = 0;
  let fail1 = 0;
  let ok2 = 0;
  let fail2 = 0;
  pm.showVideoAd(() => ok1++, () => fail1++, { scene: 'revive' });
  pm.showVideoAd(() => ok2++, () => fail2++, { scene: 'refresh' });
  assert.equal(ok2, 0);
  assert.equal(fail2, 1);
  assert.equal(state.showCalls, 1, '不应再次 show');
  state.closeCb({ isEnded: true });
  assert.equal(ok1, 1, '第一次请求仍应正常成功');
  assert.equal(fail1, 0);
});

test('占位广告位 ID：按失败处理、不创建广告、输出明确告警', async () => {
  const state = setupDouyin();
  AD_UNIT_IDS.douyin = 'REPLACE_WITH_DOUYIN_REWARDED_AD_UNIT_ID';
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  let fail = 0;
  warns.length = 0;
  logCap.lines.length = 0;
  pm.showVideoAd(() => ok++, () => fail++, { scene: 'revive' });
  assert.equal(ok, 0);
  assert.equal(fail, 1);
  assert.equal(state.created, 0, '占位 ID 不应调用 createRewardedVideoAd');
  assert.ok(warns.some((w) => w.join(' ').indexOf('广告位 ID 未配置') >= 0), '应有明确告警');
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_show_fail {"scene":"revive","reason":"unavailable"}') >= 0);
});

test('init：无 tt/wx 自动 Mock；tt 无 createRewardedVideoAd 也 Mock；显式 mockMode 优先', () => {
  resetMock();
  PlatformManager.resetForTest();
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.mockMode, true);
  assert.equal(pm.platformKind, 'none');

  (globalThis as any).tt = { shareAppMessage() {} };
  PlatformManager.resetForTest();
  const pm2 = PlatformManager.instance;
  pm2.init();
  assert.equal(pm2.mockMode, true);
  assert.equal(pm2.platformKind, 'none');

  (globalThis as any).tt = {
    createRewardedVideoAd() {
      return {};
    },
  };
  PlatformManager.resetForTest();
  const pm3 = PlatformManager.instance;
  pm3.init({ mockMode: true });
  assert.equal(pm3.mockMode, true);
  assert.equal(pm3.platformKind, 'douyin');
});

test('抖音分享：调用 tt.shareAppMessage({title,query}) 并回调成功', () => {
  const state = setupDouyin();
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  pm.shareGame(() => ok++);
  assert.equal(ok, 1);
  assert.equal(state.shared.length, 1);
  assert.equal(state.shared[0].title, '车子消消乐');
  assert.equal(state.shared[0].query, '');
});

test('抖音震动：vibrate=true 调 tt.vibrateShort() 且不传参数；vibrate=false 不调用', () => {
  const state = setupDouyin();
  const pm = PlatformManager.instance;
  pm.init();
  pm.startVibrate(15);
  assert.equal(state.vibrated.length, 1);
  assert.equal(state.vibrated[0].length, 0, '抖音 vibrateShort 不应传微信专用参数');
  UserData.setVibrate(false);
  pm.startVibrate(15);
  assert.equal(state.vibrated.length, 1);
  UserData.setVibrate(true);
  pm.startVibrate(15);
  assert.equal(state.vibrated.length, 2);
});

test('抖音 getBenchmarkLevel：读取 tt.getSystemInfoSync().benchmarkLevel', () => {
  setupDouyin({ benchmarkLevel: 12 });
  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.getBenchmarkLevel(), 12);
});

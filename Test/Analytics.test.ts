// Analytics：平台真实上报（wx/tt reportAnalytics）、字段规范化、异常回退 Mock、广告/分享漏斗与业务事件
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { UserData } from '../assets/scripts/core/UserData';
import { Analytics } from '../assets/scripts/platform/Analytics';
import { AD_UNIT_IDS } from '../assets/scripts/platform/PlatformConfig';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { captureLog, flushPromises, resetMock } from './helpers';

const ORIG_WECHAT_AD = AD_UNIT_IDS.wechat;
const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

beforeEach(() => {
  resetMock();
  UserData.resetForTest();
  UserData.load();
  PlatformManager.resetForTest();
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  AD_UNIT_IDS.wechat = 'test-wechat-rewarded-ad';
  AD_UNIT_IDS.douyin = 'test-douyin-rewarded-ad';
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
  delete (globalThis as any).wx;
  delete (globalThis as any).tt;
  AD_UNIT_IDS.wechat = ORIG_WECHAT_AD;
  PlatformManager.resetForTest();
});

function mockLines(): string[] {
  return logCap.lines.filter((l) => l.indexOf('[Analytics:Mock]') === 0);
}

test('有 wx.reportAnalytics 时调用微信真实上报并传入事件名/字段，不打印 Mock 日志', () => {
  const calls: any[] = [];
  (globalThis as any).wx = {
    reportAnalytics(name: string, data: any) {
      calls.push({ name, data });
    },
  };
  Analytics.track('level_start', { level: 1 });
  assert.deepEqual(calls, [{ name: 'level_start', data: { level: 1 } }]);
  assert.equal(logCap.lines.length, 0, '平台上报成功时不再回退 Mock 日志');
});

test('wx 无 reportAnalytics 时走 tt.reportAnalytics', () => {
  const calls: any[] = [];
  (globalThis as any).wx = {};
  (globalThis as any).tt = {
    reportAnalytics(name: string, data: any) {
      calls.push({ name, data });
    },
  };
  Analytics.trackStartLevel(2);
  assert.deepEqual(calls, [{ name: 'level_start', data: { level: 2 } }]);
  assert.equal(logCap.lines.length, 0);
});

test('无 wx/tt 上报 API 时回退 AnalyticsMock，只打日志不抛错', () => {
  Analytics.track('custom_event', { a: 1, b: 'x' });
  Analytics.track('plain_event');
  assert.deepEqual(logCap.lines, [
    '[Analytics:Mock] custom_event {"a":1,"b":"x"}',
    '[Analytics:Mock] plain_event',
  ]);
});

test('平台上报抛异常时被捕获并回退 Mock，不向外抛出', () => {
  (globalThis as any).wx = {
    reportAnalytics() {
      throw new Error('report broken');
    },
  };
  assert.doesNotThrow(() => Analytics.track('level_start', { level: 3 }));
  assert.equal(logCap.lines.length, 1);
  assert.equal(logCap.lines[0], '[Analytics:Mock] level_start {"level":3}');
});

test('normalizeData：对象转 JSON 字符串、长字符串截断、保留数字/布尔、跳过 undefined、null 转空串', () => {
  const calls: any[] = [];
  (globalThis as any).wx = {
    reportAnalytics(name: string, data: any) {
      calls.push({ name, data });
    },
  };
  const long = 'x'.repeat(260);
  Analytics.track('evt', {
    level: 5,
    ok: true,
    obj: { a: 1, b: 'z' },
    long,
    empty: undefined,
    none: null,
  });
  const data = calls[0].data;
  assert.equal(data.level, 5);
  assert.equal(data.ok, true);
  assert.equal(data.obj, '{"a":1,"b":"z"}');
  assert.equal(data.long.length, 200);
  assert.equal('empty' in data, false);
  assert.equal(data.none, '');
});

test('既有事件封装与旧 AnalyticsMock 语义一致：level_start / level_finish / ad_click', () => {
  Analytics.trackStartLevel(4);
  Analytics.trackFinishLevel(4, 'win');
  Analytics.trackFinishLevel(4, 'fail');
  Analytics.trackAdClick('refresh');
  assert.deepEqual(mockLines(), [
    '[Analytics:Mock] level_start {"level":4}',
    '[Analytics:Mock] level_finish {"level":4,"result":"win"}',
    '[Analytics:Mock] level_finish {"level":4,"result":"fail"}',
    '[Analytics:Mock] ad_click {"scene":"refresh"}',
  ]);
});

test('业务事件封装：parking_unlock / item_use / revive_result', () => {
  Analytics.trackParkingUnlock(6, 'ad');
  Analytics.trackParkingUnlock(4, 'share');
  Analytics.trackItemUse('sort');
  Analytics.trackReviveResult(true);
  Analytics.trackReviveResult(false);
  assert.deepEqual(mockLines(), [
    '[Analytics:Mock] parking_unlock {"slot":6,"method":"ad"}',
    '[Analytics:Mock] parking_unlock {"slot":4,"method":"share"}',
    '[Analytics:Mock] item_use {"item":"sort"}',
    '[Analytics:Mock] revive_result {"ok":1}',
    '[Analytics:Mock] revive_result {"ok":0}',
  ]);
});

test('Mock 广告成功：按序上报 ad_request → ad_show_success → ad_close_complete（含 scene）', () => {
  const pm = PlatformManager.instance;
  pm.init(); // 无 SDK → Mock
  let ok = 0;
  let fail = 0;
  logCap.lines.length = 0;
  pm.showVideoAd(
    () => ok++,
    () => fail++,
    { scene: 'revive' }
  );
  assert.equal(ok, 1);
  assert.equal(fail, 0);
  assert.deepEqual(mockLines(), [
    '[Analytics:Mock] ad_request {"scene":"revive"}',
    '[Analytics:Mock] ad_show_success {"scene":"revive"}',
    '[Analytics:Mock] ad_close_complete {"scene":"revive"}',
  ]);
});

test('Mock 广告失败：上报 ad_request → ad_show_fail(reason=error)，无 close_complete', () => {
  const pm = PlatformManager.instance;
  pm.init();
  pm.setMockResult(false);
  let ok = 0;
  let fail = 0;
  logCap.lines.length = 0;
  pm.showVideoAd(
    () => ok++,
    () => fail++,
    { scene: 'refresh' }
  );
  assert.equal(ok, 0);
  assert.equal(fail, 1);
  assert.deepEqual(mockLines(), [
    '[Analytics:Mock] ad_request {"scene":"refresh"}',
    '[Analytics:Mock] ad_show_fail {"scene":"refresh","reason":"error"}',
  ]);
});

test('真实广告漏斗：show resolve 后上报 ad_show_success；看完 complete / 中途关闭 interrupt', async () => {
  const events: Array<{ name: string; data: any }> = [];
  let closeCb: any = null;
  (globalThis as any).wx = {
    reportAnalytics(name: string, data: any) {
      events.push({ name, data });
    },
    createRewardedVideoAd() {
      return {
        onClose(cb: any) {
          closeCb = cb;
        },
        show() {
          return Promise.resolve();
        },
        load() {
          return Promise.resolve();
        },
      };
    },
  };
  const pm = PlatformManager.instance;
  pm.init();
  assert.equal(pm.mockMode, false);

  let ok = 0;
  let fail = 0;
  pm.showVideoAd(
    () => ok++,
    () => fail++,
    { scene: 'vip' }
  );
  await flushPromises();
  closeCb({ isEnded: true });
  assert.equal(ok, 1);
  assert.deepEqual(events, [
    { name: 'ad_request', data: { scene: 'vip' } },
    { name: 'ad_show_success', data: { scene: 'vip' } },
    { name: 'ad_close_complete', data: { scene: 'vip' } },
  ]);

  events.length = 0;
  pm.showVideoAd(
    () => ok++,
    () => fail++,
    { scene: 'vip' }
  );
  await flushPromises();
  closeCb({ isEnded: false });
  assert.equal(ok, 1);
  assert.equal(fail, 1);
  assert.deepEqual(events, [
    { name: 'ad_request', data: { scene: 'vip' } },
    { name: 'ad_show_success', data: { scene: 'vip' } },
    { name: 'ad_close_interrupt', data: { scene: 'vip' } },
  ]);
});

test('真实分享：成功上报 share_request/share_success；缺少分享 API 上报 share_fail(unavailable)', () => {
  const events: Array<{ name: string; data: any }> = [];
  let shared: any = null;
  (globalThis as any).wx = {
    reportAnalytics(name: string, data: any) {
      events.push({ name, data });
    },
    createRewardedVideoAd() {
      return {};
    },
    shareAppMessage(opts: any) {
      shared = opts;
    },
  };
  PlatformManager.resetForTest();
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  pm.shareGame(() => ok++);
  assert.equal(ok, 1);
  assert.equal(shared.title, '车子消消乐');
  assert.deepEqual(events, [
    { name: 'share_request', data: {} },
    { name: 'share_success', data: {} },
  ]);

  // 缺少 shareAppMessage
  events.length = 0;
  (globalThis as any).wx = {
    reportAnalytics(name: string, data: any) {
      events.push({ name, data });
    },
    createRewardedVideoAd() {
      return {};
    },
  };
  PlatformManager.resetForTest();
  const pm2 = PlatformManager.instance;
  pm2.init();
  let fail = 0;
  pm2.shareGame(
    () => {},
    () => fail++
  );
  assert.equal(fail, 1);
  assert.deepEqual(events, [
    { name: 'share_request', data: {} },
    { name: 'share_fail', data: { reason: 'unavailable' } },
  ]);
});

test('Mock 分享：上报 share_request/share_success 并保留 Mock 日志', () => {
  const pm = PlatformManager.instance;
  pm.init();
  let ok = 0;
  pm.shareGame(() => ok++);
  assert.equal(ok, 1);
  assert.ok(logCap.lines.some((l) => l === '[PlatformManager:Mock] shareGame'));
  assert.deepEqual(mockLines(), [
    '[Analytics:Mock] share_request {}',
    '[Analytics:Mock] share_success {}',
  ]);
});

// PlatformWechat：微信分支集成（wx 存档、激励视频复活、分享解锁车位、震动、存储异常兜底）
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, EventTouch, find, Input, input, Label, Node, sys, Vec3 } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { AD_UNIT_IDS } from '../assets/scripts/platform/PlatformConfig';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
  flushPromises,
  getMock,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  resetMock,
  tapButton,
  waitFor,
} from './helpers';

const originalPlatform = (sys as any).platform;
const ORIG_WECHAT_AD = AD_UNIT_IDS.wechat;
const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

const SINGLE_CAR_LEVEL = {
  levelId: 1,
  cars: [{ type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 }],
  garages: [],
};

interface WxState {
  created: number;
  showCalls: number;
  loadCalls: number;
  shared: any[];
  vibrated: any[];
  closeCb: any;
  rejectShow: boolean;
}

interface SetupWxOptions {
  extraWx?: Record<string, any>;
  omitWx?: string[];
  levels?: any[];
}

async function setupWx(options: SetupWxOptions = {}) {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  GamePage.current = null;
  PlatformManager.resetForTest();

  const store = new Map<string, string>();
  const state: WxState = {
    created: 0,
    showCalls: 0,
    loadCalls: 0,
    shared: [],
    vibrated: [],
    closeCb: null,
    rejectShow: false,
  };
  const fakeAd = {
    onClose(cb: any) {
      state.closeCb = cb;
    },
    show() {
      state.showCalls++;
      return state.rejectShow ? Promise.reject(new Error('show failed')) : Promise.resolve();
    },
    load() {
      state.loadCalls++;
      return Promise.resolve();
    },
  };
  const wxObj: any = {
    getStorageSync(k: string) {
      return store.has(k) ? store.get(k) : undefined;
    },
    setStorageSync(k: string, v: any) {
      store.set(String(k), String(v));
    },
    removeStorageSync(k: string) {
      store.delete(k);
    },
    createRewardedVideoAd() {
      state.created++;
      return fakeAd;
    },
    shareAppMessage(opts: any) {
      state.shared.push(opts);
    },
    vibrateShort(opts: any) {
      state.vibrated.push(opts);
    },
    ...(options.extraWx || {}),
  };
  for (const key of options.omitWx || []) delete wxObj[key];

  (globalThis as any).wx = wxObj;
  (sys as any).platform = 'WECHAT_GAME';

  installDefaultBundleLoader({ levels: options.levels || [makeSmallLevel(1), makeSmallLevel(2)] });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();

  PlatformManager.resetForTest();
  PlatformManager.instance.init();
  assert.equal(PlatformManager.instance.mockMode, false, '微信平台应关闭 mock 模式');
  return { state, store, src, wxObj };
}

function toastTexts(): string[] {
  const sysNode = find('UI/ToastSysterm');
  if (!sysNode) return [];
  return sysNode.children
    .filter((c: any) => c.active)
    .map((c: any) => {
      const l = c.getChildByPath('bg/Label');
      return l ? l.getComponent(Label).string : '';
    });
}

function tapParking(index: number): void {
  const sprite = find('Scene/Parkings')!.children[index].children[0];
  const wp = sprite.getWorldPosition();
  getMock().cameraRay = { origin: { x: wp.x, y: 5, z: wp.z }, direction: { x: 0, y: -1, z: 0 }, enabled: true };
  input.emit(Input.EventType.TOUCH_START, new (EventTouch as any)(10, 10));
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
  AD_UNIT_IDS.wechat = 'test-wechat-rewarded-ad';
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
  (sys as any).platform = originalPlatform;
  delete (globalThis as any).wx;
  AD_UNIT_IDS.wechat = ORIG_WECHAT_AD;
  PlatformManager.resetForTest();
});

// ===========================================================================
test('微信存档：优先读写 wx storage、不落 localStorage；模拟重启后从存档关卡开始', async () => {
  const { store } = await setupWx();
  assert.equal(UserData.data.level, 1);

  UserData.completeLevel(1);
  assert.equal(UserData.data.level, 2);
  assert.ok(store.has('carcolors_save_v1'), '应写入 wx storage');
  assert.equal(JSON.parse(store.get('carcolors_save_v1')!).level, 2);
  assert.equal((sys as any).localStorage.getItem('carcolors_save_v1'), null, '不应写 localStorage');

  // 模拟重启
  UserData.resetForTest();
  const reloaded = UserData.load();
  assert.equal(reloaded.level, 2);

  const gp = (await LayerManager.open(UIID.GamePage)) as GamePage;
  assert.equal(gp.getLevelId(), 2);
  assert.equal(gp.getNode('leveltext')!.getComponent(Label).string, '第2关');
});

test('微信激励视频：复活页复用同一广告实例；中断失败保持弹窗，看完成功复活关闭', async () => {
  const { state } = await setupWx();
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();
  m.settleFail('manual');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  const revive = LayerManager.get(UIID.RevivePage)!;

  tapButton(revive.node.getChildByPath('btn_bg2'));
  assert.equal(state.created, 1);
  assert.equal(state.showCalls, 1);
  assert.equal(typeof state.closeCb, 'function');

  // 中途关闭：视为失败
  state.closeCb({ isEnded: false });
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.RevivePage), true);
  assert.equal(m.status, 'fail');
  assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);

  // 第二次仍复用同一广告实例
  tapButton(revive.node.getChildByPath('btn_bg2'));
  assert.equal(state.created, 1, '应复用已创建的激励视频实例');
  assert.equal(state.showCalls, 2);

  state.closeCb({ isEnded: true });
  await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.equal(GamePage.current, gp);
});

test('微信激励视频：show() reject → 复活失败 toast、弹窗保持并尝试 load()', async () => {
  const { state } = await setupWx();
  state.rejectShow = true;
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();
  m.settleFail('manual');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);

  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_bg2'));
  await waitFor(() => toastTexts().indexOf('视频播放未完成！') >= 0, 2000);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), true);
  assert.equal(m.status, 'fail');
  assert.ok(state.loadCalls >= 1, '展示失败后应调用 load() 重新加载');
});

test('微信分享：解锁 4 号车位并调用 wx.shareAppMessage；缺少分享 API 时提示且保持锁定', async () => {
  const { state } = await setupWx();
  await LayerManager.open(UIID.GamePage, { level: 1 });
  tapParking(4);
  assert.equal(state.shared.length, 1);
  assert.equal(state.shared[0].title, '车子消消乐');
  assert.equal(state.shared[0].query, '');

  await setupWx({ omitWx: ['shareAppMessage'] });
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const m = gp.getModel();
  tapParking(4);
  await flushPromises();
  assert.equal(m.parkings[4].state, 'locked');
  assert.equal(find('Scene/Parkings')!.children[4].name, 'lock');
  assert.ok(toastTexts().indexOf('分享未完成') >= 0);
});

test('微信震动：受 UserData.data.vibrate 过滤；storage 写异常时仅告警不中断进度', async () => {
  const { state } = await setupWx();
  const pm = PlatformManager.instance;
  pm.startVibrate(20);
  assert.equal(state.vibrated.length, 1);
  UserData.setVibrate(false);
  pm.startVibrate(20);
  assert.equal(state.vibrated.length, 1);
  UserData.setVibrate(true);

  await setupWx({
    extraWx: {
      setStorageSync() {
        throw new Error('quota exceeded');
      },
    },
  });
  warns.length = 0;
  assert.doesNotThrow(() => UserData.completeLevel(1));
  assert.equal(UserData.data.level, 2, '写盘失败不影响内存进度');
  assert.ok(warns.some((w) => w.join(' ').indexOf('StorageManager') >= 0), '应输出存储告警');
});

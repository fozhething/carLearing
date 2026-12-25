// Popups：设置页 / 成功 / 失败 / 复活 / 刷新 / 排序 / 直升机的完整按钮与广告流程
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, find, Label, Node, Sprite } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
  flushPromises,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  resetMock,
  tapButton,
  waitFor,
} from './helpers';

const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

const SINGLE_CAR_LEVEL = {
  levelId: 1,
  cars: [{ type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 }],
  garages: [],
};

async function setup(levels?: any[]) {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  GamePage.current = null;
  PlatformManager.resetForTest();
  delete (globalThis as any).wx;
  installDefaultBundleLoader({ levels: levels || [makeSmallLevel(1), makeSmallLevel(2)] });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();
  return { src };
}

async function openGame(levels?: any[]): Promise<GamePage> {
  await setup(levels);
  return (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
}

function toastTexts(): string[] {
  const sys = find('UI/ToastSysterm');
  if (!sys) return [];
  return sys.children
    .filter((c: any) => c.active)
    .map((c: any) => {
      const l = c.getChildByPath('bg/Label');
      return l ? l.getComponent(Label).string : '';
    });
}

function labelOf(comp: any, path: string): string {
  return comp.getNode(path)!.getComponent(Label).string;
}

function spriteRgba(comp: any, path: string): number[] {
  const c = comp.getNode(path)!.getComponent(Sprite).color;
  return [c.r, c.g, c.b, c.a];
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
});

// ===========================================================================
// SettingPage
// ===========================================================================
test('SettingPage(fromGame=true)：开关文案/颜色/持久化/toast；关闭与继续都恢复暂停', async () => {
  const gp = await openGame();
  tapButton(gp.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);
  const sp = LayerManager.get(UIID.SettingPage)!;

  assert.equal(gp.getModel().isPaused, true);
  assert.equal(sp.getNode('panel/btn_restart')!.active, true);
  assert.equal(labelOf(sp, 'panel/btn_continue/Label'), '继续游戏');
  assert.equal(labelOf(sp, 'panel/row_bgm/btn_bgm/Label'), '已开启');
  assert.equal(labelOf(sp, 'panel/row_sfx/btn_sfx/Label'), '已开启');
  assert.deepEqual(spriteRgba(sp, 'panel/row_bgm/btn_bgm'), [34, 197, 94, 255]);
  assert.deepEqual(spriteRgba(sp, 'panel/row_sfx/btn_sfx'), [34, 197, 94, 255]);

  // 关闭 BGM
  tapButton(sp.node.getChildByPath('panel/row_bgm/btn_bgm'));
  assert.equal(UserData.data.bgmOn, false);
  assert.equal(labelOf(sp, 'panel/row_bgm/btn_bgm/Label'), '已关闭');
  assert.deepEqual(spriteRgba(sp, 'panel/row_bgm/btn_bgm'), [115, 120, 136, 255]);
  assert.ok(toastTexts().indexOf('背景音乐已关闭') >= 0);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).bgmOn, false);

  // 关闭 SFX
  tapButton(sp.node.getChildByPath('panel/row_sfx/btn_sfx'));
  assert.equal(UserData.data.sfxOn, false);
  assert.equal(labelOf(sp, 'panel/row_sfx/btn_sfx/Label'), '已关闭');
  assert.deepEqual(spriteRgba(sp, 'panel/row_sfx/btn_sfx'), [115, 120, 136, 255]);
  assert.ok(toastTexts().indexOf('游戏音效已关闭') >= 0);

  // 再开 BGM：文案/颜色恢复并写盘
  tapButton(sp.node.getChildByPath('panel/row_bgm/btn_bgm'));
  assert.equal(UserData.data.bgmOn, true);
  assert.equal(labelOf(sp, 'panel/row_bgm/btn_bgm/Label'), '已开启');
  assert.deepEqual(spriteRgba(sp, 'panel/row_bgm/btn_bgm'), [34, 197, 94, 255]);
  assert.ok(toastTexts().indexOf('背景音乐已开启') >= 0);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).bgmOn, true);

  // 关闭按钮恢复暂停
  tapButton(sp.node.getChildByPath('panel/btn_close'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(gp.getModel().isPaused, false);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);

  // 继续游戏按钮同样恢复暂停（复用 GamePage 暂停状态）
  gp.setPaused(true);
  await LayerManager.open(UIID.SettingPage, { fromGame: true });
  const sp2 = LayerManager.get(UIID.SettingPage)!;
  tapButton(sp2.node.getChildByPath('panel/btn_continue'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(gp.getModel().isPaused, false);
  assert.equal(GamePage.current, gp);
});

test('SettingPage(fromGame=false)：隐藏重开、文案为「确定」；局内重开会重置当前关', async () => {
  const gp = await openGame();
  // 局外设置
  const sp = await LayerManager.open(UIID.SettingPage, { fromGame: false });
  assert.ok(sp);
  assert.equal(sp!.getNode('panel/btn_restart')!.active, false);
  assert.equal(labelOf(sp, 'panel/btn_continue/Label'), '确定');
  tapButton(sp!.node.getChildByPath('panel/btn_close'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage), 2000);
  assert.equal(gp.getModel().isPaused, false, '局外设置关闭不应影响玩法');

  // 局内先制造进度再重开
  const m = gp.getModel();
  const frontColor = m.roleQueue[0];
  const targetCar = m.cars.find((c) => c.state === 'board' && c.color === frontColor);
  assert.ok(targetCar, '应存在与队首同色的 board 车');
  const targetId = targetCar.id;
  assert.equal(m.handleCarTap(targetId).kind, 'move');
  m.finishCarMove(targetId);
  const boarded = m.processBoarding();
  assert.equal(boarded.kind, 'boarded');
  assert.equal(m.getCar(targetId)!.roleNum, 1);

  tapButton(gp.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);
  const sp2 = LayerManager.get(UIID.SettingPage)!;
  assert.equal(sp2.getNode('panel/btn_restart')!.active, true);
  tapButton(sp2.node.getChildByPath('panel/btn_restart'));
  await waitFor(() => !LayerManager.isOpen(UIID.SettingPage) && m.getCar(targetId)!.state === 'board', 3000);
  assert.equal(m.status, 'playing');
  assert.equal(m.levelId, 1);
  assert.equal(m.isPaused, false);
  assert.equal(m.roleQueue.length, 24);
  assert.equal(m.getCar(targetId)!.roleNum, 0);
  assert.equal(gp.getLevelId(), 1);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
});

// ===========================================================================
// SuccessPage / FailPage
// ===========================================================================
test('SuccessPage：下一关进入存档关卡且不自增进度；返回关闭 GamePage 并打开首页', async () => {
  const gp = await openGame([SINGLE_CAR_LEVEL, makeSmallLevel(2)]);
  UserData.completeLevel(1); // 模拟通关后存档推进到第 2 关
  assert.equal(UserData.data.level, 2);

  await LayerManager.open(UIID.SuccessPage, { levelId: 1 });
  const success = LayerManager.get(UIID.SuccessPage)!;
  tapButton(success.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.SuccessPage) && gp.getLevelId() === 2, 3000);
  assert.equal(gp.getModel().levelId, 2);
  assert.equal(labelOf(gp, 'leveltext'), '第2关');
  assert.equal(UserData.data.level, 2, 'SuccessPage 不应重复推进进度');
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);

  // 返回按钮
  await LayerManager.open(UIID.SuccessPage, { levelId: 2 });
  const success2 = LayerManager.get(UIID.SuccessPage)!;
  tapButton(success2.node.getChildByPath('btn_bg1'));
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(LayerManager.isOpen(UIID.SuccessPage), false);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(GamePage.current, null);
  assert.equal(find('Scene/Levels')!.children.length, 0, '关闭 GamePage 应清理棋盘节点');
});

test('FailPage：重玩重置模型并保持 GamePage；返回首页并清理棋盘', async () => {
  const gp = await openGame();
  const m = gp.getModel();

  m.settleFail('manual');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);

  // 重玩
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg2'));
  await waitFor(
    () => !LayerManager.isOpen(UIID.FailPage) && m.status === 'playing' && m.getCar('c0')!.state === 'board',
    3000
  );
  assert.equal(GamePage.current, gp);
  assert.equal(LayerManager.isOpen(UIID.GamePage), true);
  assert.equal(m.levelId, 1);
  assert.equal(m.isPaused, false);
  assert.equal(m.roleQueue.length, 24);
  assert.equal(labelOf(gp, 'leveltext'), '第1关');

  // 再次失败 → 返回首页
  m.settleFail('again');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  tapButton(LayerManager.get(UIID.FailPage)!.node.getChildByPath('btn_bg1'));
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), false);
  assert.equal(GamePage.current, null);
  assert.equal(find('Scene/Levels')!.children.length, 0);
});

// ===========================================================================
// RevivePage
// ===========================================================================
test('RevivePage：广告点击埋点、失败 toast 保持、成功复活关闭、关闭进入 FailPage', async () => {
  const gp = await openGame();
  const m = gp.getModel();
  m.settleFail('manual');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  const revive = LayerManager.get(UIID.RevivePage)!;

  logCap.lines.length = 0;
  PlatformManager.instance.setMockResult(false);
  tapButton(revive.node.getChildByPath('btn_bg2'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.RevivePage), true, '广告失败保持复活弹窗');
  assert.equal(m.status, 'fail');
  assert.equal(m.isPaused, false);
  assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"revive"}') >= 0);

  PlatformManager.instance.setMockResult(true);
  tapButton(revive.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.RevivePage), 2000);
  assert.equal(m.status, 'playing');
  assert.equal(m.isPaused, false);
  assert.equal(GamePage.current, gp);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] revive_result {"ok":1}') >= 0, '复活成功应上报 revive_result');

  // 再次失败 → 关闭复活页进入失败页
  m.settleFail('again');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);
  tapButton(LayerManager.get(UIID.RevivePage)!.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), true);
});

// ===========================================================================
// 工具弹窗：Refresh / Sort / Vip
// ===========================================================================
test('RefreshPage / SortPage：广告失败保持暂停+toast+埋点；广告成功关闭并恢复；关闭按钮恢复', async () => {
  const gp = await openGame();
  const entries: Array<[string, UIID, string]> = [
    ['btn_shuaxin', UIID.RefreshPage, 'refresh'],
    ['btn_paixu', UIID.SortPage, 'sort'],
  ];
  for (const [btnPath, uiId, scene] of entries) {
    PlatformManager.instance.setMockResult(false);
    tapButton(gp.node.getChildByPath(btnPath));
    await waitFor(() => LayerManager.isOpen(uiId), 2000);
    const popup = LayerManager.get(uiId)!;
    assert.equal(gp.getModel().isPaused, true);

    logCap.lines.length = 0;
    tapButton(popup.node.getChildByPath('btn_bg2'));
    await flushPromises();
    assert.equal(LayerManager.isOpen(uiId), true, `${scene} 广告失败保持弹窗`);
    assert.equal(gp.getModel().isPaused, true, `${scene} 广告失败保持暂停`);
    assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);
    assert.ok(logCap.lines.indexOf(`[Analytics:Mock] ad_click {"scene":"${scene}"}`) >= 0);

    PlatformManager.instance.setMockResult(true);
    logCap.lines.length = 0;
    tapButton(popup.node.getChildByPath('btn_bg2'));
    await waitFor(() => !LayerManager.isOpen(uiId), 2000);
    assert.equal(gp.getModel().isPaused, false, `${scene} 广告成功恢复游戏`);
    assert.equal(GamePage.current, gp);
    assert.ok(
      logCap.lines.indexOf(`[Analytics:Mock] item_use {"item":"${scene}"}`) >= 0,
      `${scene} 成功使用应上报 item_use`
    );
    assert.ok(
      logCap.lines.indexOf(`[Analytics:Mock] ad_request {"scene":"${scene}"}`) >= 0,
      `${scene} 广告应带 scene 上报漏斗`
    );

    // 关闭按钮路径
    tapButton(gp.node.getChildByPath(btnPath));
    await waitFor(() => LayerManager.isOpen(uiId), 2000);
    assert.equal(gp.getModel().isPaused, true);
    tapButton(LayerManager.get(uiId)!.node.getChildByPath('btn_close'));
    await waitFor(() => !LayerManager.isOpen(uiId), 2000);
    assert.equal(gp.getModel().isPaused, false);
  }
});

test('VipPage：广告失败保持；成功关闭并进入选车状态（保持暂停）；关闭按钮恢复', async () => {
  const gp = await openGame();
  tapButton(gp.node.getChildByPath('btn_xiaochu'));
  await waitFor(() => LayerManager.isOpen(UIID.VipPage), 2000);
  const popup = LayerManager.get(UIID.VipPage)!;
  assert.equal(gp.getModel().isPaused, true);

  logCap.lines.length = 0;
  PlatformManager.instance.setMockResult(false);
  tapButton(popup.node.getChildByPath('btn_bg2'));
  await flushPromises();
  assert.equal(LayerManager.isOpen(UIID.VipPage), true);
  assert.equal(gp.getModel().isPaused, true);
  assert.equal(gp.isChoosingVip(), false);
  assert.ok(toastTexts().indexOf('视频播放未完成！') >= 0);
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] ad_click {"scene":"vip"}') >= 0);

  PlatformManager.instance.setMockResult(true);
  logCap.lines.length = 0;
  tapButton(popup.node.getChildByPath('btn_bg2'));
  await waitFor(() => !LayerManager.isOpen(UIID.VipPage), 2000);
  assert.equal(gp.isChoosingVip(), true);
  assert.equal(gp.getNode('chooseTip')!.active, true);
  assert.equal(gp.getModel().isPaused, true, '选车状态保持暂停');
  assert.ok(logCap.lines.indexOf('[Analytics:Mock] item_use {"item":"vip"}') >= 0, 'VIP 使用成功应上报 item_use');

  // 重开当前关重置选车状态后，验证关闭按钮恢复暂停
  await gp.restartLevel();
  assert.equal(gp.isChoosingVip(), false);
  tapButton(gp.node.getChildByPath('btn_xiaochu'));
  await waitFor(() => LayerManager.isOpen(UIID.VipPage), 2000);
  tapButton(LayerManager.get(UIID.VipPage)!.node.getChildByPath('btn_close'));
  await waitFor(() => !LayerManager.isOpen(UIID.VipPage), 2000);
  assert.equal(gp.getModel().isPaused, false);
  assert.equal(gp.isChoosingVip(), false);
});

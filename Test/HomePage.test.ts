// HomePage：开始游戏 → GamePage；设置入口；关卡配置缺失时保持首页并 toast
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, find, Label, Node } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { HomePage } from '../assets/scripts/layers/HomePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { LayerType, UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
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

async function setupHome(levels: any[] = [makeSmallLevel(1)]) {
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
  installDefaultBundleLoader({ levels });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();
  const home = (await LayerManager.open(UIID.HomePage)) as HomePage;
  return { src, home };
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

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
});

test('点击「开始游戏」：打开 GamePage（存档当前关），显示第1关，关闭 HomePage，播放按钮音效', async () => {
  const { src, home } = await setupHome();
  assert.equal(UserData.data.level, 1);

  tapButton(home.node.getChildByPath('Button'));
  await waitFor(() => LayerManager.isOpen(UIID.GamePage), 2000);
  await waitFor(() => !LayerManager.isOpen(UIID.HomePage), 2000);

  const gp = LayerManager.get(UIID.GamePage);
  assert.ok(gp instanceof GamePage);
  assert.equal(GamePage.current, gp);
  assert.equal(gp!.getLevelId(), 1);
  assert.equal(gp!.getModel().levelId, 1);
  assert.equal(gp!.getNode('leveltext')!.getComponent(Label).string, '第1关');
  assert.equal(gp!.node.parent, LayerManager.getLayer(LayerType.UI));

  assert.equal(src.oneShotCalls.length, 1);
  assert.equal(src.oneShotCalls[0].clip, AudioManager.getClip('button_ok'));
  assert.equal(src.oneShotCalls[0].volume, 1);
  assert.equal(toastTexts().length, 0);
});

test('点击设置入口：打开 SettingPage（fromGame=false：隐藏重开、确定文案）', async () => {
  const { src, home } = await setupHome();
  tapButton(home.node.getChildByPath('btn_setting'));
  await waitFor(() => LayerManager.isOpen(UIID.SettingPage), 2000);

  const setting = LayerManager.get(UIID.SettingPage)!;
  assert.equal(setting.node.parent, LayerManager.getLayer(LayerType.PopUp));
  assert.equal(setting.getNode('panel/btn_restart')!.active, false);
  assert.equal(setting.getNode('panel/btn_continue/Label')!.getComponent(Label).string, '确定');
  assert.equal(src.oneShotCalls.length, 1);
  assert.equal(LayerManager.isOpen(UIID.GamePage), false);
});

test('存档指向不存在的关卡：保持 HomePage、GamePage 不打开、toast「关卡正在制作中」', async () => {
  const { home } = await setupHome([makeSmallLevel(1)]);
  UserData.completeLevel(4); // level -> 5
  assert.equal(UserData.data.level, 5);

  tapButton(home.node.getChildByPath('Button'));
  await waitFor(() => toastTexts().indexOf('关卡正在制作中') >= 0, 2000);

  assert.equal(LayerManager.isOpen(UIID.HomePage), true, 'HomePage 应保持打开');
  assert.equal(LayerManager.isOpen(UIID.GamePage), false, 'GamePage 应自行关闭');
  assert.equal(GamePage.current, null);
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 1);
  assert.ok(toastTexts().indexOf('关卡正在制作中') >= 0);
});

test('HomePage 被复用后按钮不会重复绑定（只触发一次）', async () => {
  const { src, home } = await setupHome();
  const again = await LayerManager.open(UIID.HomePage);
  assert.equal(again, home);

  tapButton(home.node.getChildByPath('Button'));
  await waitFor(() => LayerManager.isOpen(UIID.GamePage), 2000);
  await waitFor(() => !LayerManager.isOpen(UIID.HomePage), 2000);

  assert.equal(src.oneShotCalls.length, 1, '音效只应播放一次');
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.filter((c: any) => c.name === 'GamePage').length, 1);
});

test('按钮节点缺失时 bindClick 只 warn 不抛错，其它按钮仍可用', async () => {
  const { home } = await setupHome();
  home.node.getChildByName('btn_setting')!.destroy();
  assert.doesNotThrow(() => home.onAdded());
  assert.ok(warns.some((w) => w.join(' ').indexOf('找不到按钮节点') >= 0));
  assert.equal(LayerManager.isOpen(UIID.SettingPage), false);

  tapButton(home.node.getChildByPath('Button'));
  await waitFor(() => LayerManager.isOpen(UIID.GamePage), 2000);
});

// GMLayer：?gm=1 动态调试层、跳关 / 直接通关 / 立即出车 / 解锁车位、Root 只自动打开一次
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioSource, Button, find, Label, Node } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { Root } from '../assets/scripts/core/Root';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { GMLayer } from '../assets/scripts/layers/GMLayer';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { LayerType, UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  advanceTime,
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

const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

const SINGLE_CAR_LEVEL = {
  levelId: 1,
  cars: [{ type: 'Sedan', color: 'Blue', x: 0, z: 0, rotY: 0 }],
  garages: [],
};

function resetStatics(): void {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  GamePage.current = null;
  PlatformManager.resetForTest();
  GMLayer.resetForTest();
  delete (globalThis as any).wx;
  delete (globalThis as any).location;
}

async function setup(levels?: any[]) {
  resetStatics();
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

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
  console.warn = origWarn;
  delete (globalThis as any).location;
  GMLayer.resetForTest();
});

// ===========================================================================
test('GMLayer.open：动态挂到 Dialog 层、按钮齐全、重复 open 复用、关闭后可重开', async () => {
  await setup();
  const gm = GMLayer.open();
  assert.ok(gm);
  assert.equal(GMLayer.current, gm);
  assert.equal(gm!.node.parent, LayerManager.getLayer(LayerType.Dialog));

  const buttons: Array<[string, string]> = [
    ['btn_prev_level', '上一关'],
    ['btn_next_level', '下一关'],
    ['btn_win', '直接通关'],
    ['btn_dispense', '立即出车'],
    ['btn_unlock', '解锁车位'],
    ['btn_close', '关闭'],
  ];
  for (const [name, text] of buttons) {
    const btn = gm!.node.getChildByName(name);
    assert.ok(btn, `缺少按钮 ${name}`);
    assert.ok(btn.getComponent(Button), `${name} 应带 Button`);
    assert.equal(btn.getChildByName('Label').getComponent(Label).string, text);
  }

  // 重复 open 返回同一实例，不重复创建节点
  assert.equal(GMLayer.open(), gm);
  assert.equal(
    LayerManager.getLayer(LayerType.Dialog)!.children.filter((c: Node) => c.name === 'GMLayer').length,
    1
  );

  // 关闭按钮
  tapButton(gm!.node.getChildByName('btn_close'));
  assert.equal(GMLayer.current, null);
  assert.equal(LayerManager.getLayer(LayerType.Dialog)!.children.length, 0);
  const gm2 = GMLayer.open();
  assert.ok(gm2);
  assert.notEqual(gm2, gm);
  assert.equal(warns.length, 0, `不应有警告: ${warns.map((w) => w.join(' ')).join(' | ')}`);
});

test('GMLayer.jumpToLevel：从首页打开 GamePage 并关闭首页；局内切关；钳制 1..100；缺关卡返回 false', async () => {
  await setup([makeSmallLevel(1), makeSmallLevel(2), makeSmallLevel(100)]);
  await LayerManager.open(UIID.HomePage);
  const gm = GMLayer.open()!;
  assert.equal(GamePage.current, null);

  assert.equal(await gm.jumpToLevel(2), true);
  const gp = GamePage.current!;
  assert.ok(gp instanceof GamePage);
  assert.equal(gp.getLevelId(), 2);
  assert.equal(LayerManager.isOpen(UIID.HomePage), false, '打开 GamePage 后应关闭首页');

  // 局内按钮「上一关」
  tapButton(gm.node.getChildByName('btn_prev_level'));
  await waitFor(() => gp.getLevelId() === 1, 3000);
  assert.equal(gp.getNode('leveltext')!.getComponent(Label).string, '第1关');

  // 钳制到 1 / 100
  assert.equal(await gm.jumpToLevel(0), true);
  assert.equal(gp.getLevelId(), 1);
  assert.equal(await gm.jumpToLevel(999), true);
  assert.equal(gp.getLevelId(), 100);
  assert.equal(gp.getNode('leveltext')!.getComponent(Label).string, '第100关');

  // 配置不存在：返回 false，保持当前关并提示
  assert.equal(await gm.jumpToLevel(99), false);
  assert.equal(gp.getLevelId(), 100);
  assert.equal(gp.getModel().levelId, 100);
  assert.ok(toastTexts().indexOf('关卡正在制作中') >= 0);
});

test('GMLayer.winLevel：forceComplete + settleWin 走唯一结算入口，只结算一次并推进存档 / 打开 SuccessPage', async () => {
  await setup([makeSmallLevel(1), makeSmallLevel(2)]);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const gm = GMLayer.open()!;
  const m = gp.getModel();

  let completeCalls = 0;
  const origComplete = (UserData as any).completeLevel;
  (UserData as any).completeLevel = (cleared: number) => {
    completeCalls++;
    origComplete(cleared);
  };

  try {
    logCap.lines.length = 0;
    assert.equal(gm.winLevel(), true);
    assert.equal(m.status, 'win');
    assert.equal(m.isSettled, true);
    assert.equal(m.roleQueue.length, 0);
    assert.equal(m.cars.every((c) => c.state === 'gone'), true);
    // forceComplete 本身不 emit LEVEL_WIN
    assert.equal(
      logCap.lines.filter((l) => l.indexOf('[Analytics:Mock] level_finish') === 0).length,
      1,
      'settleWin 触发一次正常结算'
    );

    await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
    assert.equal(UserData.data.level, 2);
    assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 2);
    assert.equal(completeCalls, 1);
    assert.ok(logCap.lines.some((l) => l.indexOf('"result":"win"') >= 0));

    // 重复点击不会重复结算/重复推进
    assert.equal(gm.winLevel(), false);
    await flushPromises();
    assert.equal(completeCalls, 1);
    assert.equal(
      logCap.lines.filter((l) => l.indexOf('[Analytics:Mock] level_finish') === 0).length,
      1
    );

    // 下一关后点按钮「直接通关」
    LayerManager.close(UIID.SuccessPage);
    await gm.jumpToLevel(2);
    assert.equal(gp.getLevelId(), 2);
    logCap.lines.length = 0;
    tapButton(gm.node.getChildByName('btn_win'));
    assert.equal(m.levelId, 2);
    assert.equal(m.status, 'win');
    await waitFor(() => LayerManager.isOpen(UIID.SuccessPage), 2000);
    assert.equal(UserData.data.level, 3);
    assert.equal(completeCalls, 2);
    assert.ok(
      logCap.lines.some(
        (l) =>
          l.indexOf('[Analytics:Mock] level_finish') === 0 &&
          l.indexOf('"level":2') >= 0 &&
          l.indexOf('"result":"win"') >= 0
      )
    );
  } finally {
    (UserData as any).completeLevel = origComplete;
  }
});

test('GMLayer.finishDispenseNow / unlockAllParkings：立即结束出车动画、解锁 4/5/6 车位并同步视觉', async () => {
  await setup([makeSmallLevel(1, { garages: true })]);
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  const gm = GMLayer.open()!;
  const m = gp.getModel();

  // 解锁 4/5/6
  assert.equal(gm.unlockAllParkings(), 3);
  const slots = find('Scene/Parkings')!.children;
  for (const i of [4, 5, 6]) {
    assert.equal(m.parkings[i].state, 'empty');
    assert.equal(slots[i].name, 'empty');
    assert.equal(slots[i].getChildByPath('sprite/park-001')!.active, true);
  }
  assert.equal(slots[4].getChildByPath('sprite/park-002')!.active, false);
  assert.equal(gm.unlockAllParkings(), 0, '已解锁车位不重复计数');

  // 受控 tween 下先让车库进入出车中状态，再立即完成
  getMock().tweenManual = true;
  try {
    gp.update(1 / 60);
    assert.equal(m.garages[0].busy, true);
    assert.equal(m.getCar('g0_0')!.state, 'dispensing');
    assert.equal(gm.finishDispenseNow(), 1);
    assert.equal(m.garages[0].busy, false);
    assert.equal(m.getCar('g0_0')!.state, 'board');
    assert.equal(gm.finishDispenseNow(), 0);
  } finally {
    getMock().tweenManual = false;
    getMock().flushTweens();
  }
});

// ===========================================================================
// Root ?gm=1 入口
// ===========================================================================
test('Root ?gm=1：启动完成 0.05s 后自动打开 GMLayer 且只打开一次', async () => {
  resetStatics();
  installDefaultBundleLoader({ levels: [makeSmallLevel(1)] });
  const scene = makeScene();
  const root = scene.getChildByName('Scene').addComponent(Root) as Root;
  (globalThis as any).location = { search: '?foo=1&gm=1' };

  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  assert.equal(GMLayer.current, null, '延时前不应打开 GM');

  advanceTime(0.04);
  assert.equal(GMLayer.current, null, '未到 0.05s 不应打开');
  advanceTime(0.02);
  assert.ok(GMLayer.current, '延时后应打开 GM 调试层');
  assert.equal(GMLayer.current!.node.parent, LayerManager.getLayer(LayerType.Dialog));

  const first = GMLayer.current;
  root.start();
  advanceTime(0.2);
  const gmNodes = LayerManager.getLayer(LayerType.Dialog)!.children.filter((c: Node) => c.name === 'GMLayer');
  assert.equal(gmNodes.length, 1, '重复 start 不应重复打开');
  assert.equal(GMLayer.current, first);
});

test('Root 无 ?gm=1：不自动打开 GMLayer', async () => {
  resetStatics();
  installDefaultBundleLoader({ levels: [makeSmallLevel(1)] });
  const scene = makeScene();
  const root = scene.getChildByName('Scene').addComponent(Root) as Root;
  root.start();
  await waitFor(() => LayerManager.isOpen(UIID.HomePage), 3000);
  advanceTime(0.2);
  assert.equal(GMLayer.current, null);
  assert.equal(
    LayerManager.getLayer(LayerType.Dialog)!.children.filter((c: Node) => c.name === 'GMLayer').length,
    0
  );
});

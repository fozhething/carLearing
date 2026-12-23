// LayerManager：四层容器、打开/复用/去重/关闭幂等、参数传递、Toast
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { find, Label, Node, UITransform } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { HomePage } from '../assets/scripts/layers/HomePage';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { LayerType, UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  advanceTime,
  captureLog,
  getMock,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  resetMock,
  tapButton,
} from './helpers';

const origWarn = console.warn;
let warns: any[] = [];

async function setup(loaderOpts: Parameters<typeof installDefaultBundleLoader>[0] = {}) {
  resetMock();
  AssetsManager.resetForTest();
  ConfigLoader.resetForTest();
  AudioManager.resetForTest();
  LayerManager.resetForTest();
  UserData.resetForTest();
  EventManager.clear();
  GamePage.current = null;
  installDefaultBundleLoader({ levels: [makeSmallLevel(1)], ...loaderOpts });
  const scene = makeScene();
  await ConfigLoader.loadAll();
  return { scene };
}

beforeEach(() => {
  warns = [];
  console.warn = (...args: any[]) => warns.push(args);
});

afterEach(() => {
  console.warn = origWarn;
});

test('init 在 UI 根节点下创建 4 个层容器：UI → PopUp → Dialog → Notify', async () => {
  const { scene } = await setup();
  const uiRoot = scene.getChildByName('UI');
  LayerManager.init(uiRoot);
  const names = ['LayerUI', 'LayerPopUp', 'LayerDialog', 'LayerNotify'];
  const children = uiRoot.children;
  const tail = children.slice(children.length - 4).map((c: any) => c.name);
  assert.deepEqual(tail, names);
  for (const n of names) {
    const node = uiRoot.getChildByName(n);
    assert.ok(node, `应创建 ${n}`);
    assert.ok(node.getComponent(UITransform), `${n} 应有 UITransform`);
  }
  assert.equal(LayerManager.getLayer(LayerType.UI)!.name, 'LayerUI');
  assert.equal(LayerManager.getLayer(LayerType.PopUp)!.name, 'LayerPopUp');
  assert.equal(LayerManager.getLayer(LayerType.Dialog)!.name, 'LayerDialog');
  assert.equal(LayerManager.getLayer(LayerType.Notify)!.name, 'LayerNotify');
  const idx = names.map((n) => uiRoot.children.findIndex((c: any) => c.name === n));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), '四层顺序应依次向上');
});

test('init 幂等：重复调用与已有同名层节点都复用，不重复创建', async () => {
  const { scene } = await setup();
  const uiRoot = scene.getChildByName('UI');
  const existing = new Node('LayerPopUp');
  uiRoot.addChild(existing);
  LayerManager.init(uiRoot);
  LayerManager.init(uiRoot);
  assert.equal(uiRoot.children.filter((c: any) => c.name === 'LayerPopUp').length, 1);
  assert.equal(LayerManager.getLayer(LayerType.PopUp), existing);
  for (const n of ['LayerUI', 'LayerPopUp', 'LayerDialog', 'LayerNotify']) {
    assert.equal(uiRoot.children.filter((c: any) => c.name === n).length, 1);
  }
  assert.doesNotThrow(() => LayerManager.init(null));
});

test('open：加载预制体 → 实例化 → addComponent → 挂到对应层 → onAdded', async () => {
  const { scene } = await setup();
  LayerManager.init(scene.getChildByName('UI'));

  const comp = await LayerManager.open(UIID.HomePage);
  assert.ok(comp instanceof HomePage);
  assert.equal(comp!.uiId, UIID.HomePage);
  assert.equal(comp!.node.name, 'HomePage');
  assert.equal(comp!.node.parent, LayerManager.getLayer(LayerType.UI));
  assert.equal(LayerManager.get(UIID.HomePage), comp);
  assert.equal(LayerManager.isOpen(UIID.HomePage), true);

  const setting = await LayerManager.open(UIID.SettingPage, { fromGame: true });
  assert.equal(setting!.node.parent, LayerManager.getLayer(LayerType.PopUp));
  assert.equal(setting!.getNode('panel/btn_restart')!.active, true);
  assert.equal(setting!.getNode('panel/btn_continue/Label')!.getComponent(Label)!.string, '继续游戏');
});

test('open 复用：同一 UIID 返回同一组件、节点不重复、置为同级最前并重新 onAdded(params)', async () => {
  const { scene } = await setup();
  const uiRoot = scene.getChildByName('UI');
  LayerManager.init(uiRoot);
  const home = await LayerManager.open(UIID.HomePage);
  const game = await LayerManager.open(UIID.GamePage, { level: 1 });
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 2);

  const home2 = await LayerManager.open(UIID.HomePage);
  assert.equal(home2, home);
  const children = LayerManager.getLayer(LayerType.UI)!.children;
  assert.equal(children.length, 2);
  assert.equal(children[0], game!.node);
  assert.equal(children[1], home!.node, '复用时 HOME 应被置为同级最前');

  // 弹窗复用并重新 onAdded(newParams)
  const s1 = await LayerManager.open(UIID.SettingPage, { fromGame: false });
  assert.equal(s1!.getNode('panel/btn_restart')!.active, false);
  assert.equal(s1!.getNode('panel/btn_continue/Label')!.getComponent(Label)!.string, '确定');
  const s2 = await LayerManager.open(UIID.SettingPage, { fromGame: true });
  assert.equal(s2, s1);
  assert.equal(LayerManager.getLayer(LayerType.PopUp)!.children.length, 1);
  assert.equal(s2!.getNode('panel/btn_restart')!.active, true);
  assert.equal(s2!.getNode('panel/btn_continue/Label')!.getComponent(Label)!.string, '继续游戏');
});

test('open 并发去重：同一 UIID 同时打开只加载一次、只创建 1 个节点', async () => {
  const { scene } = await setup({ delay: 15 });
  LayerManager.init(scene.getChildByName('UI'));
  const p1 = LayerManager.open(UIID.SettingPage, { fromGame: false });
  const p2 = LayerManager.open(UIID.SettingPage, { fromGame: false });
  assert.equal(p1, p2, '加载中的同一 UIID 应复用同一个 Promise');
  const [c1, c2] = await Promise.all([p1, p2]);
  assert.ok(c1);
  assert.equal(c1, c2);
  assert.equal(LayerManager.getLayer(LayerType.PopUp)!.children.length, 1);
  const uiBundle = getMock().bundles.get('UI');
  assert.equal(uiBundle.loads.filter((l: any) => l.path === 'SettingPage').length, 1);
});

test('close：关闭销毁节点、调用 onRemoved、幂等；未知 UIID 不抛错', async () => {
  const { scene } = await setup();
  LayerManager.init(scene.getChildByName('UI'));
  const comp = await LayerManager.open(UIID.HomePage);
  const node = comp!.node;
  LayerManager.close(UIID.HomePage);
  assert.equal(LayerManager.isOpen(UIID.HomePage), false);
  assert.equal(LayerManager.get(UIID.HomePage), null);
  assert.equal(comp!.node, null);
  assert.equal(node.isValid, false);
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 0);
  assert.doesNotThrow(() => LayerManager.close(UIID.HomePage));
  assert.doesNotThrow(() => LayerManager.close(UIID.VipPage));
});

test('closeAll：按层关闭或全部关闭', async () => {
  const { scene } = await setup();
  LayerManager.init(scene.getChildByName('UI'));
  await LayerManager.open(UIID.HomePage);
  await LayerManager.open(UIID.SettingPage, { fromGame: false });
  await LayerManager.open(UIID.SuccessPage, { levelId: 1 });
  await LayerManager.open(UIID.FailPage, { levelId: 1 });

  LayerManager.closeAll([LayerType.PopUp]);
  assert.equal(LayerManager.isOpen(UIID.HomePage), true);
  assert.equal(LayerManager.isOpen(UIID.SettingPage), false);
  assert.equal(LayerManager.isOpen(UIID.SuccessPage), false);
  assert.equal(LayerManager.isOpen(UIID.FailPage), false);
  assert.equal(LayerManager.getLayer(LayerType.PopUp)!.children.length, 0);

  LayerManager.closeAll();
  assert.equal(LayerManager.isOpen(UIID.HomePage), false);
  assert.equal(LayerManager.getLayer(LayerType.UI)!.children.length, 0);
});

test('open 失败：预制体缺失返回 null、warn、不影响其它页面', async () => {
  const { scene } = await setup({ omitPrefabs: ['SortPage'] });
  LayerManager.init(scene.getChildByName('UI'));
  const comp = await LayerManager.open(UIID.SortPage);
  assert.equal(comp, null);
  assert.equal(LayerManager.isOpen(UIID.SortPage), false);
  assert.ok(warns.some((w) => w.join(' ').indexOf('SortPage') >= 0));
  // 之后仍可正常打开其它页面
  const home = await LayerManager.open(UIID.HomePage);
  assert.ok(home);
});

test('open：未知 UIID 或未 init 时返回 null 并 warn', async () => {
  const { scene } = await setup();
  LayerManager.init(scene.getChildByName('UI'));
  const bad = await LayerManager.open('NotAUI' as any);
  assert.equal(bad, null);
  assert.ok(warns.length >= 1);

  LayerManager.resetForTest();
  const noInit = await LayerManager.open(UIID.HomePage);
  assert.equal(noInit, null);
});

test('toast：克隆 ToastItem、设置文案、同屏叠加、到期自动销毁；缺少 ToastSysterm 时降级 console.log', async () => {
  const { scene } = await setup();
  LayerManager.init(scene.getChildByName('UI'));
  const toastSys = find('UI/ToastSysterm');
  assert.ok(toastSys);
  assert.equal(toastSys!.children.length, 1, '初始仅有模板 ToastItem');

  LayerManager.toast('你好');
  LayerManager.toast('世界');
  assert.equal(toastSys!.children.length, 3);
  const clones = toastSys!.children.filter((c: any) => c.active);
  assert.equal(clones.length, 2);
  assert.equal(clones[0].getChildByPath('bg/Label').getComponent(Label).string, '你好');
  assert.equal(clones[1].getChildByPath('bg/Label').getComponent(Label).string, '世界');

  // 1 秒时还未销毁
  advanceTime(1);
  assert.equal(toastSys!.children.filter((c: any) => c.active).length, 2);
  // 再 1 秒到期销毁
  advanceTime(1);
  assert.equal(toastSys!.children.filter((c: any) => c.active).length, 0);
  assert.equal(toastSys!.children.length, 1, '销毁后只剩模板');

  // 缺少 ToastSysterm 节点时降级为 console.log
  resetMock();
  const cap = captureLog();
  try {
    assert.doesNotThrow(() => LayerManager.toast('降级提示'));
    assert.ok(cap.lines.some((l) => l === '[Toast] 降级提示'));
  } finally {
    cap.restorer();
  }
});

test('toast 通过按钮触发（例如关卡配置缺失）能显示在 ToastSysterm 下', async () => {
  const { scene } = await setup({ levels: [makeSmallLevel(1)] });
  LayerManager.init(scene.getChildByName('UI'));
  await LayerManager.open(UIID.HomePage);
  // 存档指向不存在的第 5 关
  UserData.completeLevel(4);
  assert.equal(UserData.data.level, 5);
  const home = LayerManager.get(UIID.HomePage)!;
  tapButton(home.node.getChildByPath('Button'));
  // 等待 GamePage 尝试打开并关闭
  for (let i = 0; i < 20 && LayerManager.getLayer(LayerType.PopUp)!.children.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  const toastSys = find('UI/ToastSysterm');
  const texts = toastSys!.children
    .filter((c: any) => c.active)
    .map((c: any) => c.getChildByPath('bg/Label').getComponent(Label).string);
  assert.ok(texts.indexOf('关卡正在制作中') >= 0, `toast 应显示 关卡正在制作中，实际: ${texts.join(',')}`);
});

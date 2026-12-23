// UIButtons：9 个页面/弹窗的按钮路径与绑定正确；BaseComp.bindClick 语义（Button.CLICK / TOUCH_END / 缺失 warn / 去重）
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { _decorator, AudioSource, Button, find, Label, Node, Sprite } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { ConfigLoader } from '../assets/scripts/core/ConfigLoader';
import { EventManager } from '../assets/scripts/core/EventManager';
import { UserData } from '../assets/scripts/core/UserData';
import { GamePage } from '../assets/scripts/layers/GamePage';
import { PlatformManager } from '../assets/scripts/platform/PlatformManager';
import { BaseComp } from '../assets/scripts/ui/BaseComp';
import { LayerManager } from '../assets/scripts/ui/LayerManager';
import { UIID } from '../assets/scripts/ui/GameUIConfig';
import {
  captureLog,
  installDefaultBundleLoader,
  makeScene,
  makeSmallLevel,
  resetMock,
  tapButton,
  waitFor,
} from './helpers';

const { ccclass } = _decorator;

@ccclass('BindTestComp')
class BindTestComp extends BaseComp {
  count = 0;
  bindAll(): void {
    this.bindClick('plain', this.onTap);
    this.bindClick('withBtn', this.onTap);
    this.bindClick('missing', this.onTap);
  }
  onTap(): void {
    this.count++;
  }
  getChild(path: string): Node | null {
    return this.getNode(path);
  }
  labelOf(path: string): string | null {
    const l = this.getLabel(path);
    return l ? l.string : null;
  }
}

const origWarn = console.warn;
let warns: any[] = [];
let logCap: ReturnType<typeof captureLog>;

async function setup() {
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
  installDefaultBundleLoader({ levels: [makeSmallLevel(1)] });
  makeScene();
  LayerManager.init(find('UI'));
  const src: any = new Node('AudioHost').addComponent(AudioSource);
  AudioManager.init(src);
  await AudioManager.loadClips(['bgm', 'button_ok']);
  await ConfigLoader.loadAll();
  UserData.load();
  return { src };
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

// ---------------------------------------------------------------------------
// 9 个页面/弹窗的节点路径与按钮绑定表
// ---------------------------------------------------------------------------
interface PageExpect {
  ui: UIID;
  params?: any;
  buttons: string[];
  labels?: Array<[string, string]>;
}

const PAGE_TABLE: PageExpect[] = [
  { ui: UIID.HomePage, buttons: ['Button', 'btn_setting'] },
  {
    ui: UIID.GamePage,
    params: { level: 1 },
    buttons: ['btn_shuaxin', 'btn_paixu', 'btn_xiaochu', 'btn_setting'],
    labels: [['chooseTip/Label', '点击选择VIP汽车']],
  },
  {
    ui: UIID.SettingPage,
    params: { fromGame: false },
    buttons: [
      'panel/btn_close',
      'panel/btn_continue',
      'panel/row_bgm/btn_bgm',
      'panel/row_sfx/btn_sfx',
      'panel/btn_restart',
    ],
    labels: [
      ['panel/btn_continue/Label', '确定'],
      ['panel/row_bgm/btn_bgm/Label', '已开启'],
      ['panel/row_sfx/btn_sfx/Label', '已开启'],
    ],
  },
  {
    ui: UIID.SuccessPage,
    params: { levelId: 1 },
    buttons: ['btn_bg2', 'btn_bg1'],
    labels: [
      ['btn_bg2/Label', '下一关'],
      ['btn_bg1/Label', '返回'],
    ],
  },
  {
    ui: UIID.FailPage,
    params: { levelId: 1 },
    buttons: ['btn_bg1', 'btn_bg2'],
    labels: [
      ['btn_bg1/Label', '返回'],
      ['btn_bg2/Label', '重玩'],
    ],
  },
  {
    ui: UIID.RevivePage,
    params: { levelId: 1 },
    buttons: ['btn_bg2', 'btn_close'],
    labels: [['btn_bg2/Label', '复活']],
  },
  {
    ui: UIID.RefreshPage,
    buttons: ['btn_bg2', 'btn_close'],
    labels: [['btn_bg2/Label', '使用']],
  },
  {
    ui: UIID.SortPage,
    buttons: ['btn_bg2', 'btn_close'],
    labels: [['btn_bg2/Label', '使用']],
  },
  {
    ui: UIID.VipPage,
    buttons: ['btn_bg2', 'btn_close'],
    labels: [['btn_bg2/Label', '使用']],
  },
];

test('9 个页面/弹窗：所有绑定按钮路径存在且带 Button 组件，关键文案正确', async () => {
  await setup();
  let checked = 0;
  for (const row of PAGE_TABLE) {
    const comp = await LayerManager.open(row.ui, row.params);
    assert.ok(comp, `${row.ui} 应成功打开`);
    assert.equal(comp!.uiId, row.ui);
    for (const path of row.buttons) {
      const btn = comp!.node.getChildByPath(path);
      assert.ok(btn, `${row.ui} 缺少按钮节点: ${path}`);
      assert.ok(btn.getComponent(Button), `${row.ui} 的 ${path} 应带 Button 组件`);
      checked++;
    }
    for (const [path, expected] of row.labels || []) {
      const node = comp!.node.getChildByPath(path);
      assert.ok(node, `${row.ui} 缺少文案节点: ${path}`);
      const label = node.getComponent(Label);
      assert.ok(label, `${row.ui} 的 ${path} 应带 Label 组件`);
      assert.equal(label.string, expected, `${row.ui} 的 ${path} 文案`);
    }
    // 设置页开关 Sprite
    if (row.ui === UIID.SettingPage) {
      const bgmSprite = comp!.node.getChildByPath('panel/row_bgm/btn_bgm').getComponent(Sprite);
      assert.ok(bgmSprite);
      assert.deepEqual(
        [bgmSprite.color.r, bgmSprite.color.g, bgmSprite.color.b, bgmSprite.color.a],
        [34, 197, 94, 255]
      );
    }
    LayerManager.close(row.ui);
    LayerManager.close(UIID.FailPage);
    await waitFor(() => !LayerManager.isOpen(row.ui), 1000);
  }
  assert.equal(checked, PAGE_TABLE.reduce((n, r) => n + r.buttons.length, 0));
  assert.equal(warns.length, 0, '不应出现找不到节点的 warn');
});

// ---------------------------------------------------------------------------
// BaseComp.bindClick 语义
// ---------------------------------------------------------------------------
test('bindClick：非 Button 节点退回 TOUCH_END；Button 用 CLICK；缺失路径 warn 不抛错；重复绑定去重', () => {
  const root = new Node('Root');
  const plain = new Node('plain');
  root.addChild(plain);
  const withBtn = new Node('withBtn');
  withBtn.addComponent(Button);
  root.addChild(withBtn);

  const comp = root.addComponent(BindTestComp) as BindTestComp;
  comp.bindAll();
  assert.equal(comp.count, 0);
  assert.ok(warns.some((w) => w.join(' ').indexOf('missing') >= 0));

  // 普通节点：TOUCH_END 触发；CLICK 不触发
  plain.emit(Node.EventType.TOUCH_END);
  assert.equal(comp.count, 1);
  plain.emit(Button.EventType.CLICK);
  assert.equal(comp.count, 1);

  // Button 节点：CLICK 触发；TOUCH_END 不触发
  withBtn.emit(Button.EventType.CLICK);
  assert.equal(comp.count, 2);
  withBtn.emit(Node.EventType.TOUCH_END);
  assert.equal(comp.count, 2);

  // 重复绑定不会叠加
  comp.bindAll();
  plain.emit(Node.EventType.TOUCH_END);
  assert.equal(comp.count, 3);
  withBtn.emit(Button.EventType.CLICK);
  assert.equal(comp.count, 4);

  assert.equal(comp.labelOf('missing'), null);
  assert.equal(comp.labelOf('plain'), null);
  assert.equal(comp.getChild('plain'), plain);
});

// ---------------------------------------------------------------------------
// 关闭按钮真实生效
// ---------------------------------------------------------------------------
test('弹窗关闭按钮真实绑定：设置 / 刷新 / 排序 / 直升机 关闭并恢复暂停', async () => {
  await setup();
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;

  const cases: Array<[UIID, string]> = [
    [UIID.SettingPage, 'panel/btn_close'],
    [UIID.RefreshPage, 'btn_close'],
    [UIID.SortPage, 'btn_close'],
    [UIID.VipPage, 'btn_close'],
  ];
  for (const [uiId, closePath] of cases) {
    const params = uiId === UIID.SettingPage ? { fromGame: true } : undefined;
    const popup = await LayerManager.open(uiId, params);
    gp.setPaused(true);
    tapButton(popup!.node.getChildByPath(closePath));
    await waitFor(() => !LayerManager.isOpen(uiId), 2000);
    assert.equal(gp.getModel().isPaused, false, `${uiId} 关闭后应恢复暂停`);
  }
});

test('RevivePage 关闭按钮：关闭复活页并打开 FailPage', async () => {
  await setup();
  const gp = (await LayerManager.open(UIID.GamePage, { level: 1 })) as GamePage;
  gp.getModel().settleFail('manual');
  await waitFor(() => LayerManager.isOpen(UIID.RevivePage), 2000);

  const revive = LayerManager.get(UIID.RevivePage)!;
  tapButton(revive.node.getChildByPath('btn_close'));
  await waitFor(() => LayerManager.isOpen(UIID.FailPage), 2000);
  assert.equal(LayerManager.isOpen(UIID.RevivePage), false);
});

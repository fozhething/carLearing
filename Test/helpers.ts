// 测试辅助工具：mock 控制、默认 Bundle 加载替身、节点树/预制体构造、事件辅助
import * as cc from 'cc';
import { CAR_COLORS, LevelConfig } from '../assets/scripts/game/GameTypes';
import { CAR_SPECS } from '../assets/scripts/game/CarSpecs';

const ccAny: any = cc;

export function getMock(): any {
  return ccAny.__mock;
}

export function resetMock(): void {
  const m = getMock();
  m.reset();
  (cc as any).PhysicsSystem.instance.reset();
}

/** 推进 mock 定时器（scheduleOnce / schedule） */
export function advanceTime(dt = 0): number {
  return getMock().advanceTime(dt);
}

function node(name: string, parent?: any, active = true): any {
  const n = new ccAny.Node(name);
  if (!active) n.active = false;
  if (parent) parent.addChild(n);
  return n;
}

function addButton(parent: any, name: string, labelText?: string, parentPath?: string): any {
  let p = parent;
  if (parentPath) {
    for (const seg of parentPath.split('/')) {
      let child = p.getChildByName(seg);
      if (!child) child = node(seg, p);
      p = child;
    }
  }
  const btn = node(name, p);
  btn.addComponent(ccAny.Button);
  if (labelText !== undefined) {
    const labelNode = node('Label', btn);
    const label = labelNode.addComponent(ccAny.Label);
    label.string = labelText;
  }
  return btn;
}

// ---------------------------------------------------------------------------
// UI 预制体模板（按 03 文档 §1.5 的节点绑定表构造）
// ---------------------------------------------------------------------------
function makeHomePage(): any {
  const root = node('HomePage');
  root.addComponent(ccAny.Widget);
  addButton(root, 'Button', '开始游戏');
  const setting = addButton(root, 'btn_setting', '设置');
  const label = setting.getChildByName('Label');
  if (label) label.active = false;
  return root;
}

function makeGamePage(): any {
  const root = node('GamePage');
  root.addComponent(ccAny.Widget);
  addButton(root, 'btn_shuaxin');
  addButton(root, 'btn_paixu');
  addButton(root, 'btn_xiaochu');
  const setting = addButton(root, 'btn_setting');
  const sLabel = setting.getChildByName('Label');
  if (sLabel) sLabel.active = false;
  const leveltext = node('leveltext', root);
  leveltext.addComponent(ccAny.Label);
  const chooseTip = node('chooseTip', root, false);
  const tipLabel = node('Label', chooseTip);
  tipLabel.addComponent(ccAny.Label).string = '点击选择VIP汽车';
  return root;
}

function makeSettingPage(): any {
  const root = node('SettingPage');
  root.addComponent(ccAny.Widget);
  const panel = node('panel', root);
  addButton(panel, 'btn_close');
  const rowBgm = node('row_bgm', panel);
  const btnBgm = addButton(rowBgm, 'btn_bgm', '已开启');
  btnBgm.addComponent(ccAny.Sprite);
  const rowSfx = node('row_sfx', panel);
  const btnSfx = addButton(rowSfx, 'btn_sfx', '已开启');
  btnSfx.addComponent(ccAny.Sprite);
  addButton(panel, 'btn_restart');
  addButton(panel, 'btn_continue', '继续游戏');
  return root;
}

function makeSuccessPage(): any {
  const root = node('SuccessPage');
  root.addComponent(ccAny.Widget);
  addButton(root, 'btn_bg2', '下一关');
  addButton(root, 'btn_bg1', '返回');
  return root;
}

function makeFailPage(): any {
  const root = node('FailPage');
  root.addComponent(ccAny.Widget);
  addButton(root, 'btn_bg1', '返回');
  addButton(root, 'btn_bg2', '重玩');
  return root;
}

function makeRevivePage(): any {
  const root = node('RevivePage');
  root.addComponent(ccAny.Widget);
  addButton(root, 'btn_bg2', '复活');
  addButton(root, 'btn_close');
  return root;
}

function makeToolPage(name: string): any {
  const root = node(name);
  root.addComponent(ccAny.Widget);
  addButton(root, 'btn_bg2', '使用');
  addButton(root, 'btn_close');
  return root;
}

// ---------------------------------------------------------------------------
// 车 / 车库 / 角色预制体模板（按 04 文档 §1.6 构造）
// ---------------------------------------------------------------------------
function makeCarPrefab(type: 'Sedan' | 'Bus' | 'Minivan'): any {
  const spec = CAR_SPECS[type];
  const root = node(type);
  const rb = root.addComponent(ccAny.RigidBody);
  rb._group = 2;
  const collider = root.addComponent(ccAny.BoxCollider);
  collider.size = new cc.Vec3(spec.colliderSize.x, spec.colliderSize.y, spec.colliderSize.z);
  collider.center = new cc.Vec3(0, 0, spec.colliderCenterZ);
  collider.isTrigger = true;

  const meshs = node('Meshs', root);
  for (const color of CAR_COLORS) {
    const colorNode = node(color, meshs, color === 'Purple');
    const top = node('top', colorNode, true);
    top.addComponent(ccAny.MeshRenderer);
  }
  const wheels = node('Wheels', root);
  for (const w of ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']) node(w, wheels);
  const seats = node('Seets', root);
  for (let i = 0; i < spec.seats; i++) {
    const seat = node(i === 0 ? 'Cube' : `Cube-${String(i).padStart(3, '0')}`, seats);
    seat.setPosition(0, 0, 0);
    seat.addComponent(ccAny.MeshRenderer);
  }
  const arrow = node('arrow', root);
  arrow.addComponent(ccAny.SpriteRenderer);
  return root;
}

function makeCarboxPrefab(): any {
  const root = node('carbox');
  const mesh = node('mesh', root);
  mesh.addComponent(ccAny.MeshRenderer);
  const cars = node('cars', root);
  for (let i = 0; i < 8; i++) {
    const c = node('Sedan', cars);
    c.setPosition(0, 0, 0);
  }
  const tips = node('tips', root);
  const tipsMesh = node('mesh', tips);
  tipsMesh.addComponent(ccAny.MeshRenderer);
  node('bus', tips).addComponent(ccAny.SpriteRenderer);
  const num = node('num', tips);
  num.addComponent(ccAny.MeshRenderer);
  return root;
}

function makeCharacterPrefab(): any {
  const root = node('character_man');
  root.addComponent(ccAny.SkeletalAnimation);
  root.addComponent(ccAny.RigidBody);
  root.addComponent(ccAny.CapsuleCollider);
  const body = node('Character_Man', root);
  body.addComponent(ccAny.SkinnedMeshRenderer);
  node('mixamorig:Hips', root);
  return root;
}

function prefabOf(name: string, builder: () => any): any {
  return new ccAny.Prefab({ name, factory: builder });
}

function wrapDelay(entry: any, delay?: number): any {
  if (!delay) return entry;
  const produce = (type: any, path: string) => (typeof entry === 'function' ? entry(type, path) : entry);
  return (type: any, path: string) => ({ __delay: delay, __value: produce(type, path) });
}

export interface DefaultLoaderOptions {
  /** 关卡文件内容（{version,levelCount,levels}）或关卡数组；缺省使用 makeSmallLevel(1) */
  levels?: any;
  /** 覆盖指定资源：key 为 `bundle:path` */
  overrides?: Record<string, any>;
  /** 省略的 UI 预制体名（模拟缺失/加载失败） */
  omitPrefabs?: string[];
  /** 所有资源异步延迟返回（毫秒） */
  delay?: number;
}

export function installDefaultBundleLoader(options: DefaultLoaderOptions = {}): void {
  const m = getMock();
  m.reset();
  (cc as any).PhysicsSystem.instance.reset();
  const { levels, overrides = {}, omitPrefabs = [], delay } = options;

  const levelFile = Array.isArray(levels)
    ? { version: 1, levelCount: levels.length, levels }
    : levels && levels.levels
      ? levels
      : { version: 1, levelCount: 1, levels: [makeSmallLevel(1)] };

  const uiBuilders: Record<string, () => any> = {
    HomePage: makeHomePage,
    GamePage: makeGamePage,
    SettingPage: makeSettingPage,
    SuccessPage: makeSuccessPage,
    FailPage: makeFailPage,
    RevivePage: makeRevivePage,
    RefreshPage: () => makeToolPage('RefreshPage'),
    SortPage: () => makeToolPage('SortPage'),
    VipPage: () => makeToolPage('VipPage'),
  };

  const audioAssets: Record<string, any> = {
    bgm: () => new ccAny.AudioClip('bgm'),
    button_ok: () => new ccAny.AudioClip('button_ok'),
  };
  const uiAssets: Record<string, any> = {};
  for (const [name, builder] of Object.entries(uiBuilders)) {
    if (omitPrefabs.includes(name)) continue;
    uiAssets[name] = () => prefabOf(name, builder);
  }
  const carAssets: Record<string, any> = {
    Sedan: () => prefabOf('Sedan', () => makeCarPrefab('Sedan')),
    Bus: () => prefabOf('Bus', () => makeCarPrefab('Bus')),
    Minivan: () => prefabOf('Minivan', () => makeCarPrefab('Minivan')),
    carbox: () => prefabOf('carbox', makeCarboxPrefab),
  };
  const characterAssets: Record<string, any> = {
    character_man: () => prefabOf('character_man', makeCharacterPrefab),
  };
  for (const color of CAR_COLORS) {
    const materialName = color.toLowerCase();
    characterAssets[`materials/${materialName}`] = () => new ccAny.Material(materialName);
  }
  const resourcesAssets: Record<string, any> = {
    'config/levels': () => new ccAny.JsonAsset({ json: levelFile }),
  };

  const bundles: Array<[string, Record<string, any>]> = [
    ['Audio', audioAssets],
    ['UI', uiAssets],
    ['CarColorsCars', carAssets],
    ['CarColorsCharacter', characterAssets],
    ['resources', resourcesAssets],
  ];

  // 应用 overrides（key 形如 `UI:HomePage`）
  const overridesByBundle = new Map<string, Record<string, any>>();
  for (const [fullKey, value] of Object.entries(overrides)) {
    const idx = fullKey.indexOf(':');
    if (idx < 0) continue;
    const b = fullKey.slice(0, idx);
    const p = fullKey.slice(idx + 1);
    if (!overridesByBundle.has(b)) overridesByBundle.set(b, {});
    overridesByBundle.get(b)![p] = value;
  }

  for (const [bundleName, assets] of bundles) {
    const merged = { ...assets, ...(overridesByBundle.get(bundleName) || {}) };
    const wrapped: Record<string, any> = {};
    for (const [k, v] of Object.entries(merged)) wrapped[k] = wrapDelay(v, delay);
    m.defineBundle(bundleName, wrapped);
  }
  // 允许 overrides 注册额外 bundle
  for (const [bundleName, assets] of overridesByBundle) {
    if (bundles.some(([b]) => b === bundleName)) continue;
    const wrapped: Record<string, any> = {};
    for (const [k, v] of Object.entries(assets)) wrapped[k] = wrapDelay(v, delay);
    m.defineBundle(bundleName, wrapped);
  }
}

// ---------------------------------------------------------------------------
// 场景 / 关卡 / 事件辅助
// ---------------------------------------------------------------------------
export function makeScene(): any {
  const root = new ccAny.Node('CarColors');
  node('Main Light', root);
  const mainCamera = node('Main Camera', root);
  mainCamera.addComponent(ccAny.Camera);

  const scene = node('Scene', root);
  const grounds = node('grounds', scene);
  grounds.setPosition(0, 0, 0.65);
  const pTop = node('physicRoodTop', grounds);
  pTop.setPosition(0, 0, 3.02);
  node('leftPoint', pTop).setPosition(-10.19, 0, 0);
  node('rightPoint', pTop).setPosition(10.14, 0, 0);
  const pBottom = node('physicRoodBottom', grounds);
  pBottom.setPosition(0, 0, 31.41);
  node('leftPoint', pBottom).setPosition(-10.19, 0, 0);
  node('rightPoint', pBottom).setPosition(10.14, 0, 0);
  node('physicRoodLeft', grounds).setPosition(-10, 0, 19.658);
  node('physicRoodRight', grounds).setPosition(10, 0, 19.658);

  const parkings = node('Parkings', scene);
  parkings.setPosition(0, 0, -0.653);
  const worldXs = [5, 3, 1, -1, -3, -5, -7, 7];
  for (let i = 0; i < 8; i++) {
    const slot = node('empty', parkings);
    slot.setPosition(worldXs[i] - 2.5, 0, 4.3);
    const sprite = node('sprite', slot);
    sprite.setPosition(2.5, 0.5, -4.3);
    const base = node('park-001', sprite);
    base.addComponent(ccAny.SpriteRenderer);
    if (i >= 4) {
      const lockName = i === 4 ? 'park-002' : i <= 6 ? 'park-003' : 'park-004';
      const lock = node(lockName, sprite, false);
      lock.addComponent(ccAny.SpriteRenderer);
    }
  }

  const levels = node('Levels', scene);
  levels.setPosition(0, 0.1, 15);
  const roles = node('Roles', scene);
  roles.setPosition(3.58, 0, -5.49);
  const heliPoint = node('helicopterPoint', scene);
  heliPoint.setPosition(-14.27, 3, 0);
  node('helicopter', heliPoint, false);

  const ui = node('UI', root);
  ui.setPosition(360, 780, 0);
  ui.addComponent(ccAny.Canvas);
  const uiCamera = node('Camera', ui);
  uiCamera.addComponent(ccAny.Camera);

  const bundleLoading = node('BundleLoading', ui);
  const progressBar = node('ProgressBar', bundleLoading);
  progressBar.addComponent(ccAny.ProgressBar);
  node('Bar', progressBar);
  const loadingText = node('Text', bundleLoading);
  loadingText.addComponent(ccAny.Label).string = 'label';

  const normal = node('Normal', ui);
  normal.addComponent(ccAny.Widget);

  const toastSystem = node('ToastSysterm', ui);
  const toastItem = node('ToastItem', toastSystem, false);
  const bg = node('bg', toastItem);
  bg.addComponent(ccAny.Sprite);
  const bgLabel = node('Label', bg);
  bgLabel.addComponent(ccAny.Label);

  getMock().setScene(root);
  return root;
}

export interface SmallLevelOptions {
  garages?: boolean;
  carCount?: number;
}

export function makeSmallLevel(id = 1, options: SmallLevelOptions = {}): LevelConfig {
  const spots: Array<[number, number, number]> = [
    [0, 0, 0],
    [-5, -4, 90],
    [5, -4, 180],
    [-5, 4, 270],
    [5, 4, 0],
    [0, 5, 90],
  ];
  const types = ['Sedan', 'Sedan', 'Bus', 'Minivan', 'Sedan', 'Minivan'] as const;
  const colors = ['Blue', 'Green', 'Yellow', 'Red', 'White', 'Pink'] as const;
  const count = Math.min(options.carCount ?? 4, spots.length);
  const cars = [];
  for (let i = 0; i < count; i++) {
    const [x, z, rotY] = spots[i];
    cars.push({ type: types[i], color: colors[i], x, z, rotY });
  }
  const garages = options.garages
    ? [
        {
          x: -8,
          z: -6,
          rotY: 0,
          cars: [
            { type: 'Sedan' as const, color: 'Purple' as const },
            { type: 'Minivan' as const, color: 'Brown' as const },
          ],
        },
      ]
    : [];
  return { levelId: id, cars, garages };
}

export function tapButton(buttonNode: any): void {
  if (!buttonNode) throw new Error('tapButton: node is null');
  buttonNode.emit(ccAny.Button.EventType.CLICK);
}

export function makeTouchEvent(x: number, y: number): any {
  return new ccAny.EventTouch(x, y);
}

export function makeTouchEventWithDelta(x: number, y: number, dx: number, dy: number): any {
  const ev = new ccAny.EventTouch(x, y);
  ev.setDelta(dx, dy);
  return ev;
}

export function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function waitFor(pred: () => boolean, timeoutMs = 1000, intervalMs = 5): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('waitFor: 等待条件超时');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** 捕获 console.log 输出；返回恢复函数与已记录数组（对象用 JSON.stringify 序列化） */
export function captureLog(): { restorer: () => void; lines: string[]; raw: any[][] } {
  const original = console.log;
  const lines: string[] = [];
  const raw: any[][] = [];
  console.log = (...args: any[]) => {
    raw.push(args);
    lines.push(
      args
        .map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : String(a)))
        .join(' ')
    );
  };
  return {
    lines,
    raw,
    restorer: () => { console.log = original; },
  };
}

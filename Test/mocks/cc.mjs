// Cocos Creator 3.8 运行时替身（仅用于 Node 无头测试）
// 语义原则：关键 API 必须“真的做事”，不能是空函数。
// 例如：addComponent 立即触发一次 onLoad；destroy 后 component.node = null；tween 同步应用属性与回调。

// ---------------------------------------------------------------------------
// 全局 mock 状态
// ---------------------------------------------------------------------------
const storageMap = new Map();
const inputListeners = new Map();
const gameListeners = new Map();

export const __mock = {
  /** @type {Map<string, {name:string, assets: Map<string, any>, loads: Array<{path:string,type:any}>}>} */
  bundles: new Map(),
  /** 所有已创建节点（用于 find 查找根节点） */
  nodes: new Set(),
  scene: null,
  loadBundleCalls: [],
  /** @type {Array<any>} raycastClosest 结果队列 */
  raycastQueue: [],
  cameraRay: { origin: { x: -5, y: 10, z: -10 }, direction: { x: 0.5, y: -0.5, z: 1 }, enabled: true },
  /** tween 受控异步模式：start() 不立即执行，等待 flushTweens() */
  tweenManual: false,
  /** @type {Array<Tween>} */
  tweenQueue: [],
  /** @type {Array<{comp:any, cb:Function, delay:number, elapsed:number, once:boolean}>} 组件定时器（scheduleOnce / schedule） */
  timers: [],
  log: [],
  /** @type {Array<any>} Label3D 等创建的 mesh 记录（测试用） */
  createdMeshes: [],
  /** Cocos 性能面板（profiler）开关与调用次数（测试用） */
  profilerShowing: false,
  profilerShowCalls: 0,
  /** 推进组件定时器（测试用）：dt 秒；返回本次触发的回调次数 */
  advanceTime(dt = 0) {
    let fired = 0;
    const list = this.timers.slice();
    for (const t of list) {
      const comp = t.comp;
      const alive = comp && comp._isValid !== false && comp.node && comp.node.isValid;
      if (!alive) {
        const i = this.timers.indexOf(t);
        if (i >= 0) this.timers.splice(i, 1);
        continue;
      }
      t.elapsed += dt;
      if (t.elapsed >= t.delay) {
        if (t.once) {
          const i = this.timers.indexOf(t);
          if (i >= 0) this.timers.splice(i, 1);
          fired++;
          t.cb.call(comp);
        } else {
          t.elapsed = t.elapsed - t.delay > 0 ? t.elapsed - t.delay : 0;
          fired++;
          t.cb.call(comp);
        }
      }
    }
    return fired;
  },
  reset() {
    storageMap.clear();
    this.bundles.clear();
    this.bundles.set('resources', makeBundle('resources'));
    this.nodes.clear();
    this.scene = null;
    this.loadBundleCalls.length = 0;
    this.raycastQueue.length = 0;
    this.cameraRay = { origin: { x: -5, y: 10, z: -10 }, direction: { x: 0.5, y: -0.5, z: 1 }, enabled: true };
    this.tweenManual = false;
    this.tweenQueue.length = 0;
    this.timers.length = 0;
    this.log.length = 0;
    this.createdMeshes.length = 0;
    this.profilerShowing = false;
    this.profilerShowCalls = 0;
    inputListeners.clear();
    gameListeners.clear();
  },
  setScene(root) {
    this.scene = root;
  },
  defineBundle(name, assets = {}) {
    const b = makeBundle(name);
    for (const [k, v] of Object.entries(assets)) b.assets.set(k, v);
    this.bundles.set(name, b);
    return b;
  },
  queueRaycast(result) {
    this.raycastQueue.push(result);
  },
  flushTweens() {
    while (this.tweenQueue.length) {
      const tw = this.tweenQueue.shift();
      if (!tw._stopped) tw._run();
    }
  },
};
__mock.reset();

function makeBundle(name) {
  const bundle = {
    name,
    assets: new Map(),
    loads: [],
    load(path, type, cb) {
      if (typeof type === 'function' && cb === undefined) {
        cb = type;
        type = null;
      }
      bundle.loads.push({ path, type });
      const entry = bundle.assets.get(path);
      if (entry === undefined) {
        cb && cb(new Error(`asset not found: ${name}:${path}`));
        return;
      }
      try {
        let value = entry;
        if (typeof entry === 'function') value = entry(type, path);
        if (value && typeof value === 'object' && value.__delay != null) {
          setTimeout(() => deliver(value.__value), value.__delay);
          return;
        }
        if (value && typeof value === 'object' && value.__error != null) {
          cb && cb(value.__error instanceof Error ? value.__error : new Error(String(value.__error)));
          return;
        }
        deliver(value);
      } catch (e) {
        cb && cb(e instanceof Error ? e : new Error(String(e)));
      }
      function deliver(value) {
        if (value && value.__error != null) {
          cb && cb(value.__error instanceof Error ? value.__error : new Error(String(value.__error)));
          return;
        }
        cb && cb(null, value);
      }
    },
    release() {},
  };
  return bundle;
}

// ---------------------------------------------------------------------------
// 数学类型
// ---------------------------------------------------------------------------
export class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  clone() { return new Vec2(this.x, this.y); }
  set(x, y) { this.x = x; this.y = y; return this; }
  copyFrom(v) { this.x = v.x; this.y = v.y; return this; }
  add(v) { this.x += v.x; this.y += v.y; return this; }
  subtract(v) { this.x -= v.x; this.y -= v.y; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; return this; }
  length() { return Math.sqrt(this.x * this.x + this.y * this.y); }
  lengthSq() { return this.x * this.x + this.y * this.y; }
  normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; return this; }
  equals(v, eps = 1e-6) { return Math.abs(this.x - v.x) <= eps && Math.abs(this.y - v.y) <= eps; }
  static ZERO = new Vec2(0, 0);
}
Vec2.prototype.sub = Vec2.prototype.subtract;

export class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  clone() { return new Vec3(this.x, this.y, this.z); }
  set(x, y, z) {
    if (typeof x === 'object' && x !== null) { this.x = x.x; this.y = x.y; this.z = x.z; }
    else { this.x = x; this.y = y; this.z = z; }
    return this;
  }
  copyFrom(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  add3f(x, y, z) { this.x += x; this.y += y; this.z += z; return this; }
  subtract(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  length() { return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z); }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
  equals(v, eps = 1e-6) { return Math.abs(this.x - v.x) <= eps && Math.abs(this.y - v.y) <= eps && Math.abs(this.z - v.z) <= eps; }
  static ZERO = new Vec3(0, 0, 0);
  static ONE = new Vec3(1, 1, 1);
  static lerp(out, a, b, t) {
    out.x = a.x + (b.x - a.x) * t;
    out.y = a.y + (b.y - a.y) * t;
    out.z = a.z + (b.z - a.z) * t;
    return out;
  }
}
Vec3.prototype.sub = Vec3.prototype.subtract;

export class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  clone() { return new Quat(this.x, this.y, this.z, this.w); }
  static IDENTITY = new Quat();
  static fromEuler(out, x, y, z) {
    const rx = (x * Math.PI) / 360, ry = (y * Math.PI) / 360, rz = (z * Math.PI) / 360;
    const sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry), sz = Math.sin(rz), cz = Math.cos(rz);
    out.x = sx * cy * cz + cx * sy * sz;
    out.y = cx * sy * cz - sx * cy * sz;
    out.z = cx * cy * sz - sx * sy * cz;
    out.w = cx * cy * cz + sx * sy * sz;
    return out;
  }
}

export class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) { this.r = r; this.g = g; this.b = b; this.a = a; }
  clone() { return new Color(this.r, this.g, this.b, this.a); }
  set(r, g, b, a) {
    if (typeof r === 'object' && r !== null) { this.r = r.r; this.g = r.g; this.b = r.b; this.a = r.a; }
    else { this.r = r; this.g = g; this.b = b; this.a = a ?? this.a; }
    return this;
  }
  equals(c) { return this.r === c.r && this.g === c.g && this.b === c.b && this.a === c.a; }
  static WHITE = new Color(255, 255, 255, 255);
  static BLACK = new Color(0, 0, 0, 255);
  static RED = new Color(255, 0, 0, 255);
}

export class Rect {
  constructor(x = 0, y = 0, width = 0, height = 0) { this.x = x; this.y = y; this.width = width; this.height = height; }
  clone() { return new Rect(this.x, this.y, this.width, this.height); }
  contains(point) { return point.x >= this.x && point.x <= this.x + this.width && point.y >= this.y && point.y <= this.y + this.height; }
}

export class Size {
  constructor(width = 0, height = 0) { this.width = width; this.height = height; }
  clone() { return new Size(this.width, this.height); }
  set(w, h) { this.width = w; this.height = h; return this; }
}

// ---------------------------------------------------------------------------
// 装饰器 & 序列化标记
// ---------------------------------------------------------------------------
export const _decorator = {
  ccclass(nameOrTarget) {
    if (typeof nameOrTarget === 'function') return nameOrTarget;
    return (target) => target;
  },
  property(a, b, c) {
    if (typeof b === 'string') return undefined; // 直接用作 @property
    return function (target, key, descriptor) { return descriptor; };
  },
  executeInEditMode(target) { return target; },
  menu() { return (target) => target; },
  requireComponent() { return (target) => target; },
  disallowMultiple() { return (target) => target; },
  help() { return (target) => target; },
};
export const CCString = { __type__: 'String' };
export const CCInteger = { __type__: 'Integer' };
export const CCFloat = { __type__: 'Float' };
export const CCBoolean = { __type__: 'Boolean' };
export const Enum = (obj) => obj;

// ---------------------------------------------------------------------------
// 组件基类
// ---------------------------------------------------------------------------
export class Component {
  constructor() {
    this.node = null;
    this._onLoadCalled = false;
    this._isValid = true;
    this._scheduled = [];
  }
  get isValid() { return this._isValid !== false && !!this.node && this.node.isValid; }
  getComponent(Type) { return this.node ? this.node.getComponent(Type) : null; }
  addComponent(Type) { return this.node ? this.node.addComponent(Type) : null; }
  scheduleOnce(cb, delay = 0) {
    const timer = { comp: this, cb, delay: Math.max(0, delay || 0), elapsed: 0, once: true };
    this._scheduled.push(timer);
    __mock.timers.push(timer);
  }
  schedule(cb, interval = 0) {
    const timer = { comp: this, cb, delay: Math.max(0, interval || 0), elapsed: 0, once: false };
    this._scheduled.push(timer);
    __mock.timers.push(timer);
  }
  unschedule(cb) {
    this._scheduled = this._scheduled.filter((t) => t.cb !== cb);
    __mock.timers = __mock.timers.filter((t) => !(t.comp === this && t.cb === cb));
  }
  unscheduleAllCallbacks() {
    this._scheduled.length = 0;
    __mock.timers = __mock.timers.filter((t) => t.comp !== this);
  }
  onLoad() {}
  start() {}
  update() {}
  lateUpdate() {}
  onDestroy() {}
  onEnable() {}
  onDisable() {}
}

export class UITransform extends Component {
  constructor() {
    super();
    this._contentSize = new Size(100, 100);
    this._anchorPoint = new Vec2(0.5, 0.5);
  }
  get contentSize() { return this._contentSize; }
  set contentSize(v) { this._contentSize = new Size(v.width, v.height); }
  setContentSize(w, h) {
    if (typeof w === 'object' && w !== null) this._contentSize = new Size(w.width, w.height);
    else this._contentSize = new Size(w, h);
  }
  getContentSize() { return this._contentSize; }
  setAnchorPoint(x, y) { this._anchorPoint = typeof x === 'object' ? new Vec2(x.x, x.y) : new Vec2(x, y); }
  getAnchorPoint() { return this._anchorPoint; }
  getWorldScale() { return this.node ? this.node.getWorldScale() : new Vec3(1, 1, 1); }
  getBoundingBoxToWorld() {
    const p = this.node.getWorldPosition();
    const s = this.getWorldScale();
    const w = this._contentSize.width * s.x;
    const h = this._contentSize.height * s.y;
    const x = p.x - w * this._anchorPoint.x;
    const y = p.y - h * this._anchorPoint.y;
    return new Rect(x, y, w, h);
  }
  convertToNodeSpaceAR(worldPoint) {
    const p = this.node.getWorldPosition();
    const s = this.getWorldScale();
    return new Vec3((worldPoint.x - p.x) / (s.x || 1), (worldPoint.y - p.y) / (s.y || 1), 0);
  }
  convertToWorldSpaceAR(nodePoint) {
    const p = this.node.getWorldPosition();
    const s = this.getWorldScale();
    return new Vec3(p.x + nodePoint.x * s.x, p.y + nodePoint.y * s.y, 0);
  }
}

export class Label extends Component {
  constructor() {
    super();
    this.string = '';
    this.fontSize = 20;
    this.lineHeight = 20;
    this.color = new Color();
  }
}

export class Sprite extends Component {
  constructor() {
    super();
    this.spriteFrame = null;
    this.color = new Color();
    this.fillRange = 0;
  }
}

export class SpriteRenderer extends Component {
  constructor() {
    super();
    this.spriteFrame = null;
    this.color = new Color();
    this.visible = true;
  }
}

export class Button extends Component {
  constructor() {
    super();
    this.interactable = true;
    this.clickEvents = [];
  }
}
Button.EventType = { CLICK: 'click' };

export class Widget extends Component {}
export class Layout extends Component {}
export class BlockInputEvents extends Component {}
export class ProgressBar extends Component {
  constructor() { super(); this.progress = 0; this.totalLength = 100; }
}
export class Canvas extends Component {}
export class Mask extends Component {}
export class Graphics extends Component {}

export class MeshRenderer extends Component {
  constructor() {
    super();
    this.enabled = true;
    this._materials = [];
    this.sharedMaterial = null;
    this._materialInstances = [];
  }
  setSharedMaterial(mat, idx = 0) {
    this._materials[idx] = mat;
    this.sharedMaterial = this._materials[0] ?? null;
  }
  getSharedMaterial(idx = 0) { return this._materials[idx] ?? null; }
  get materials() { return this._materials; }
  set materials(v) { this._materials = v ? [...v] : []; }
  getMaterialInstance(idx = 0) {
    if (!this._materialInstances[idx]) {
      const props = {};
      this._materialInstances[idx] = {
        props,
        setProperty(name, value) { props[name] = value; },
      };
    }
    return this._materialInstances[idx];
  }
}

export class SkinnedMeshRenderer extends MeshRenderer {
  constructor() {
    super();
    this.skinningRoot = null;
    this.skeleton = null;
  }
}

export class Animation extends Component {
  constructor() {
    super();
    this.playCalls = [];
    this.current = null;
    this._listeners = new Map();
  }
  play(name) { this.playCalls.push(name); this.current = name; }
  stop() { this.stopped = true; }
  on(type, cb, target) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push({ cb, target });
  }
  once(type, cb, target) {
    const wrap = (...args) => {
      this._listeners.set(type, (this._listeners.get(type) || []).filter((l) => l.cb !== wrap));
      cb.apply(target, args);
    };
    this.on(type, wrap, target);
  }
  emit(type, ...args) {
    for (const l of (this._listeners.get(type) || []).slice()) l.cb.apply(l.target, args);
  }
}

export class SkeletalAnimation extends Animation {
  constructor() { super(); this.clips = []; }
}

export class AudioClip {
  constructor(name = '') { this._name = name; }
  get name() { return this._name; }
}

export class AudioSource extends Component {
  constructor() {
    super();
    this.clip = null;
    this.loop = false;
    this.volume = 1;
    this.playOnAwake = false;
    this.playing = false;
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.stopCalls = 0;
    this.oneShotCalls = [];
  }
  play() { this.playing = true; this.playCalls++; }
  pause() { this.playing = false; this.pauseCalls++; }
  stop() { this.playing = false; this.stopCalls++; }
  playOneShot(clip, volume = 1) { this.oneShotCalls.push({ clip, volume }); }
}

export class Material {
  constructor(name = '') { this._name = name; this.props = {}; }
  setProperty(name, value) { this.props[name] = value; }
}

export class ImageAsset {
  constructor(data) { this.data = data; this._nativeAsset = data; }
}

export class Texture2D {
  constructor() { this.image = null; this._width = 0; this._height = 0; this.destroyed = false; }
  reset(img) { this.image = img; if (img && img.data) { this._width = img.data.width || 0; this._height = img.data.height || 0; } }
  destroy() { this.destroyed = true; }
}

export class RigidBody extends Component {
  constructor() { super(); this.type = 0; this._group = 1; }
  getGroup() { return this._group; }
  setGroup(g) { this._group = g; }
}
export class BoxCollider extends Component {
  constructor() { super(); this.size = new Vec3(1, 1, 1); this.center = new Vec3(); this.isTrigger = false; }
}
export class CapsuleCollider extends Component {
  constructor() { super(); this.radius = 0.5; this.cylinderHeight = 1; this.center = new Vec3(); }
}

export class Camera extends Component {
  constructor() {
    super();
    this.orthoHeight = 10;
    this.visibility = 0xffffffff;
    this.priority = 0;
  }
  screenPointToRay(x, y, outRay) {
    const cfg = __mock.cameraRay;
    const ray = outRay || new Ray();
    ray.o = new Vec3(cfg.origin.x, cfg.origin.y, cfg.origin.z);
    ray.d = new Vec3(cfg.direction.x, cfg.direction.y, cfg.direction.z).normalize();
    this.lastScreenPoint = { x, y };
    return ray;
  }
}

// ---------------------------------------------------------------------------
// Node
// ---------------------------------------------------------------------------
const EVENT_TYPES = {
  TOUCH_START: 'touch-start',
  TOUCH_MOVE: 'touch-move',
  TOUCH_END: 'touch-end',
  TOUCH_CANCEL: 'touch-cancel',
  MOUSE_DOWN: 'mouse-down',
  MOUSE_MOVE: 'mouse-move',
  MOUSE_UP: 'mouse-up',
  MOUSE_WHEEL: 'mouse-wheel',
  SIZE_CHANGED: 'size-changed',
  ANCHOR_CHANGED: 'anchor-changed',
  TRANSFORM_CHANGED: 'transform-changed',
  CHILD_ADDED: 'child-added',
  CHILD_REMOVED: 'child-removed',
  DESTROY: 'destroy',
  NODE_ACTIVE_CHANGED: 'node-active-changed',
};

let nodeSeq = 0;

export class Node {
  static EventType = EVENT_TYPES;
  constructor(name = 'Node') {
    this._name = name;
    this._parent = null;
    this._children = [];
    this._active = true;
    this._components = [];
    this._lpos = new Vec3();
    this._euler = new Vec3();
    this._scale = new Vec3(1, 1, 1);
    this._worldPos = null;
    this._events = new Map();
    this._isValid = true;
    this.uuid = `mock-node-${++nodeSeq}`;
    this.layer = 0;
    __mock.nodes.add(this);
  }

  get name() { return this._name; }
  set name(v) { this._name = v; }
  get isValid() { return this._isValid; }
  get active() { return this._active; }
  set active(v) { this._active = !!v; }
  get activeInHierarchy() {
    let cur = this;
    while (cur) {
      if (!cur._active) return false;
      cur = cur._parent;
    }
    return true;
  }
  get parent() { return this._parent; }
  set parent(p) { this.setParent(p); }
  get children() { return this._children; }
  get components() { return this._components; }
  get scene() { let cur = this; while (cur._parent) cur = cur._parent; return cur; }

  addChild(child) {
    if (!child || child === this) return;
    if (child._parent) child.removeFromParent();
    child._parent = this;
    this._children.push(child);
    this.emit(EVENT_TYPES.CHILD_ADDED, child);
  }
  removeChild(child) {
    const i = this._children.indexOf(child);
    if (i >= 0) {
      this._children.splice(i, 1);
      child._parent = null;
      this.emit(EVENT_TYPES.CHILD_REMOVED, child);
    }
  }
  removeFromParent() {
    if (this._parent) this._parent.removeChild(this);
  }
  removeAllChildren() {
    for (const c of [...this._children]) this.removeChild(c);
  }
  destroyAllChildren() {
    for (const c of [...this._children]) c.destroy();
  }
  setParent(parent, keepWorld = false) {
    let world = null;
    if (keepWorld) world = this.getWorldPosition();
    if (this._parent) this._parent.removeChild(this);
    if (parent) {
      parent.addChild(this);
      if (keepWorld) this.setWorldPosition(world.x, world.y, world.z);
    } else if (keepWorld && world) {
      this.setWorldPosition(world.x, world.y, world.z);
    }
  }
  getSiblingIndex() { return this._parent ? this._parent._children.indexOf(this) : 0; }
  setSiblingIndex(index) {
    if (!this._parent) return;
    const arr = this._parent._children;
    const cur = arr.indexOf(this);
    if (cur < 0) return;
    arr.splice(cur, 1);
    const target = Math.max(0, Math.min(index, arr.length));
    arr.splice(target, 0, this);
  }

  getChildByName(name) { return this._children.find((c) => c._name === name) || null; }
  getChildByPath(path) {
    if (!path) return null;
    const segs = String(path).split('/').filter((s) => s.length > 0);
    let cur = this;
    for (const seg of segs) {
      if (!cur) return null;
      cur = cur.getChildByName(seg);
    }
    return cur || null;
  }
  getComponentsInChildren(Type, out = []) {
    for (const c of this._components) if (matchesType(c, Type)) out.push(c);
    for (const ch of this._children) ch.getComponentsInChildren(Type, out);
    return out;
  }
  getComponentInChildren(Type) { return this.getComponentsInChildren(Type)[0] || null; }

  // ---- 变换 ----
  getPosition(out) {
    const v = new Vec3(this._lpos.x, this._lpos.y, this._lpos.z);
    if (out) { out.x = v.x; out.y = v.y; out.z = v.z; return out; }
    return v;
  }
  setPosition(x, y, z) {
    if (typeof x === 'object' && x !== null) { this._lpos = new Vec3(x.x, x.y ?? 0, x.z ?? 0); }
    else { this._lpos = new Vec3(x ?? 0, y ?? 0, z ?? 0); }
    this._worldPos = null;
  }
  get position() { return this.getPosition(); }
  set position(v) { this.setPosition(v); }
  getWorldPosition(out) {
    let w;
    if (this._worldPos) w = this._worldPos.clone();
    else if (this._parent) {
      const pp = this._parent.getWorldPosition();
      const ps = this._parent.getWorldScale();
      w = new Vec3(pp.x + this._lpos.x * ps.x, pp.y + this._lpos.y * ps.y, pp.z + this._lpos.z * ps.z);
    } else {
      w = this._lpos.clone();
    }
    if (out) { out.x = w.x; out.y = w.y; out.z = w.z; return out; }
    return w;
  }
  setWorldPosition(x, y, z) {
    if (typeof x === 'object' && x !== null) this._worldPos = new Vec3(x.x, x.y ?? 0, x.z ?? 0);
    else this._worldPos = new Vec3(x ?? 0, y ?? 0, z ?? 0);
  }
  get worldPosition() { return this.getWorldPosition(); }
  set worldPosition(v) { this.setWorldPosition(v); }

  getScale(out) {
    if (out) { out.x = this._scale.x; out.y = this._scale.y; out.z = this._scale.z; return out; }
    return this._scale.clone();
  }
  setScale(x, y, z) {
    if (typeof x === 'object' && x !== null) this._scale = new Vec3(x.x, x.y ?? 1, x.z ?? 1);
    else if (y === undefined) this._scale = new Vec3(x, x, x);
    else this._scale = new Vec3(x, y ?? 1, z ?? 1);
  }
  get scale() { return this._scale; }
  set scale(v) {
    if (typeof v === 'number') this.setScale(v, v, v);
    else this.setScale(v);
  }
  getWorldScale() {
    const s = this._scale.clone();
    let p = this._parent;
    while (p) {
      s.x *= p._scale.x; s.y *= p._scale.y; s.z *= p._scale.z;
      p = p._parent;
    }
    return s;
  }
  getWorldRotation(out) {
    let yaw = 0;
    let cur = this;
    while (cur) { yaw += cur._euler.y; cur = cur._parent; }
    const q = Quat.fromEuler(new Quat(), 0, yaw, 0);
    if (out) { out.x = q.x; out.y = q.y; out.z = q.z; out.w = q.w; return out; }
    return q;
  }
  get eulerAngles() { return this._euler.clone(); }
  set eulerAngles(v) { this.setRotationFromEuler(v.x ?? 0, v.y ?? 0, v.z ?? 0); }
  get euler() { return this._euler; }
  setRotationFromEuler(x, y, z) {
    if (typeof x === 'object' && x !== null) this._euler = new Vec3(x.x ?? 0, x.y ?? 0, x.z ?? 0);
    else this._euler = new Vec3(x ?? 0, y ?? 0, z ?? 0);
  }
  get forward() {
    let yaw = 0;
    let cur = this;
    while (cur) { yaw += cur._euler.y; cur = cur._parent; }
    const rad = (yaw * Math.PI) / 180;
    return new Vec3(-Math.sin(rad), 0, -Math.cos(rad));
  }
  set forward(dir) {
    if (!dir) return;
    const rad = Math.atan2(-dir.x, -dir.z);
    this._euler = new Vec3(0, (rad * 180) / Math.PI, 0);
  }

  // ---- 组件 ----
  addComponent(Type) {
    if (typeof Type === 'string') {
      const Ctor = COMPONENT_REGISTRY[Type];
      if (!Ctor) throw new Error(`mock cc: unknown component type "${Type}"`);
      Type = Ctor;
    }
    const comp = new Type();
    comp.node = this;
    this._components.push(comp);
    if (typeof comp.onLoad === 'function' && !comp._onLoadCalled) {
      comp._onLoadCalled = true;
      comp.onLoad();
    }
    return comp;
  }
  getComponent(Type) {
    for (const c of this._components) if (matchesType(c, Type)) return c;
    return null;
  }
  getComponents(Type) {
    return this._components.filter((c) => matchesType(c, Type));
  }

  // ---- 事件 ----
  on(type, cb, target, once = false) {
    if (!this._events.has(type)) this._events.set(type, []);
    this._events.get(type).push({ cb, target, once });
    return cb;
  }
  once(type, cb, target) { return this.on(type, cb, target, true); }
  off(type, cb, target) {
    const list = this._events.get(type);
    if (!list) return;
    if (!cb) { this._events.set(type, []); return; }
    this._events.set(type, list.filter((l) => !(l.cb === cb && (target === undefined || l.target === target))));
  }
  targetOff(target) {
    for (const [type, list] of this._events) {
      this._events.set(type, list.filter((l) => l.target !== target));
    }
  }
  emit(type, ...args) {
    const list = this._events.get(type);
    if (!list || !list.length) return;
    for (const l of list.slice()) {
      if (l.once) {
        const cur = this._events.get(type) || [];
        const i = cur.indexOf(l);
        if (i >= 0) cur.splice(i, 1);
      }
      l.cb.apply(l.target, args);
    }
  }
  hasEventListener(type) { return (this._events.get(type) || []).length > 0; }

  destroy() {
    if (!this._isValid) return false;
    for (const ch of [...this._children]) ch.destroy();
    for (const c of [...this._components]) {
      if (typeof c.onDestroy === 'function') {
        try { c.onDestroy(); } catch (e) { console.warn('[mock cc] onDestroy error', e); }
      }
      c._isValid = false;
      c.node = null;
    }
    this._components.length = 0;
    this.emit(EVENT_TYPES.DESTROY);
    this._isValid = false;
    if (this._parent) this._parent.removeChild(this);
    this._children.length = 0;
    this._events.clear();
    __mock.nodes.delete(this);
    return true;
  }
}

function matchesType(comp, Type) {
  if (typeof Type === 'string') return comp.constructor && comp.constructor.name === Type;
  return comp instanceof Type;
}

const COMPONENT_REGISTRY = {
  UITransform, Label, Sprite, SpriteRenderer, Button, Widget, Layout, BlockInputEvents, ProgressBar,
  Canvas, Mask, Graphics, MeshRenderer, SkinnedMeshRenderer, Animation, SkeletalAnimation,
  AudioSource, RigidBody, BoxCollider, CapsuleCollider, Camera,
};

export function isValid(obj) {
  if (!obj) return false;
  if (obj._isValid !== undefined) return !!obj._isValid;
  if (obj.isValid !== undefined) return !!obj.isValid;
  return true;
}

export function find(path) {
  if (!path) return null;
  const segs = String(path).split('/').filter((s) => s.length > 0);
  if (!segs.length) return null;
  const roots = [];
  if (__mock.scene) roots.push(__mock.scene);
  if (!roots.length) {
    for (const n of __mock.nodes) if (!n._parent) roots.push(n);
  }
  const walk = (node, idx) => {
    let cur = node;
    for (let i = idx; i < segs.length; i++) {
      cur = cur.getChildByName(segs[i]);
      if (!cur) return null;
    }
    return cur;
  };
  for (const root of roots) {
    if (root._name === segs[0]) {
      const r = walk(root, 1);
      if (r) return r;
    }
    const stack = [...root._children];
    while (stack.length) {
      const n = stack.shift();
      if (n._name === segs[0]) {
        const r = walk(n, 1);
        if (r) return r;
      }
      stack.push(...n._children);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Prefab / instantiate
// ---------------------------------------------------------------------------
export class Prefab {
  constructor(arg) {
    this._template = null;
    this._factory = null;
    this._name = '';
    if (arg instanceof Node) { this._template = arg; this._name = arg.name; }
    else if (typeof arg === 'function') this._factory = arg;
    else if (typeof arg === 'string') this._name = arg;
    else if (arg && typeof arg === 'object') {
      if (arg.template instanceof Node) this._template = arg.template;
      if (typeof arg.factory === 'function') this._factory = arg.factory;
      this._name = arg.name || '';
    }
  }
}

export class JsonAsset {
  constructor(arg) {
    if (arg && typeof arg === 'object' && Object.prototype.hasOwnProperty.call(arg, 'json')) {
      this.json = arg.json;
    } else {
      this.json = arg;
    }
  }
}

function cloneComponent(src) {
  const Ctor = src.constructor;
  const comp = new Ctor();
  for (const k of Object.keys(src)) {
    if (k === 'node' || k === '_onLoadCalled' || k === '_isValid' || k === '_scheduled') continue;
    const v = src[k];
    if (v && typeof v === 'object' && typeof v.clone === 'function') comp[k] = v.clone();
    else if (Array.isArray(v)) comp[k] = v.map((x) => (x && typeof x === 'object' && typeof x.clone === 'function' ? x.clone() : x));
    else comp[k] = v;
  }
  return comp;
}

export function cloneNode(src) {
  const node = new Node(src._name);
  node._active = src._active;
  node._lpos = src._lpos.clone();
  node._euler = src._euler.clone();
  node._scale = src._scale.clone();
  for (const c of src._components) {
    const cc2 = cloneComponent(c);
    cc2.node = node;
    cc2._onLoadCalled = false;
    node._components.push(cc2);
  }
  for (const ch of src._children) node.addChild(cloneNode(ch));
  return node;
}

export function instantiate(original) {
  if (!original) return null;
  if (original instanceof Prefab) {
    if (original._factory) return original._factory();
    if (original._template) return cloneNode(original._template);
    return new Node(original._name || 'Prefab');
  }
  if (original instanceof Node) return cloneNode(original);
  if (original && original._template instanceof Node) return cloneNode(original._template);
  return null;
}

// ---------------------------------------------------------------------------
// tween / Tween
// ---------------------------------------------------------------------------
function applyTweenProps(target, props, isBy) {
  if (!target || !props) return;
  for (const [key, raw] of Object.entries(props)) {
    let val = typeof raw === 'function' ? raw() : raw;
    if (key === 'position') {
      const cur = target.position || new Vec3();
      const t = isBy ? new Vec3(cur.x + val.x, cur.y + (val.y ?? 0), cur.z + (val.z ?? 0)) : val;
      target.setPosition(t.x, t.y ?? 0, t.z ?? 0);
    } else if (key === 'worldPosition') {
      const cur = target.getWorldPosition();
      const t = isBy ? new Vec3(cur.x + val.x, cur.y + (val.y ?? 0), cur.z + (val.z ?? 0)) : val;
      target.setWorldPosition(t.x, t.y ?? 0, t.z ?? 0);
    } else if (key === 'scale') {
      const cur = target.getScale();
      const t = isBy
        ? new Vec3(cur.x + val.x, cur.y + (val.y ?? 0), cur.z + (val.z ?? 0))
        : val;
      target.setScale(t.x, t.y ?? 1, t.z ?? 1);
    } else if (key === 'eulerAngles') {
      target.setRotationFromEuler(val.x, val.y ?? 0, val.z ?? 0);
    } else if (key === 'forward') {
      if (typeof target.forward === 'object' && 'x' in target.forward) {
        // Node
        target.forward = val;
      } else {
        target[key] = val;
      }
    } else {
      if (typeof target[key] === 'number' && typeof val === 'number' && isBy) target[key] += val;
      else target[key] = val;
    }
  }
}

export class Tween {
  constructor(target) {
    this.target = target;
    this._actions = [];
    this._stopped = false;
    this._started = false;
    this._completed = false;
  }
  to(duration, props, opts = {}) { this._actions.push({ type: 'to', duration, props, opts }); return this; }
  by(duration, props, opts = {}) { this._actions.push({ type: 'by', duration, props, opts }); return this; }
  delay(duration) { this._actions.push({ type: 'delay', duration }); return this; }
  call(fn) { this._actions.push({ type: 'call', fn }); return this; }
  onUpdate(fn) { this._actions.push({ type: 'onUpdate', fn }); return this; }
  start() {
    if (__mock.tweenManual) {
      this._started = true;
      __mock.tweenQueue.push(this);
      return this;
    }
    this._run();
    return this;
  }
  _run() {
    if (this._stopped) return this;
    this._started = true;
    const target = this.target;
    for (const act of this._actions) {
      if (this._stopped) break;
      if (act.type === 'delay') continue;
      if (act.type === 'onUpdate') {
        try { act.fn(target, 1); } catch (e) { console.warn('[mock cc] tween onUpdate error', e); }
        continue;
      }
      if (act.type === 'call') {
        try { act.fn(); } catch (e) { console.warn('[mock cc] tween call error', e); }
        continue;
      }
      if (act.type === 'to' || act.type === 'by') {
        const opts = act.opts || {};
        if (typeof opts.onUpdate === 'function') {
          // 先以中点进度调用一次，再应用终点
          try { opts.onUpdate(target, 0.5); } catch (e) { console.warn('[mock cc] tween onUpdate error', e); }
        }
        if (typeof opts.onChange === 'function') {
          try { opts.onChange(target, 0.5); } catch (e) { console.warn('[mock cc] tween onChange error', e); }
        }
        applyTweenProps(target, act.props, act.type === 'by');
        if (typeof opts.onUpdate === 'function') {
          try { opts.onUpdate(target, 1); } catch (e) { console.warn('[mock cc] tween onUpdate error', e); }
        }
        if (typeof opts.onComplete === 'function') {
          try { opts.onComplete(target); } catch (e) { console.warn('[mock cc] tween onComplete error', e); }
        }
      }
    }
    this._completed = true;
    return this;
  }
  stop() { this._stopped = true; return this; }
  union() { return this; }
  /** 停止目标上的所有 tween（对象池复用节点时取消过期动画） */
  static stopAllByTarget(target) {
    for (const tw of __mock.tweenQueue) {
      if (tw && tw.target === target) tw._stopped = true;
    }
  }
}

export function tween(target) { return new Tween(target); }

// ---------------------------------------------------------------------------
// input / 事件
// ---------------------------------------------------------------------------
export const Input = {
  EventType: {
    TOUCH_START: 'touch-start',
    TOUCH_MOVE: 'touch-move',
    TOUCH_END: 'touch-end',
    TOUCH_CANCEL: 'touch-cancel',
    MOUSE_DOWN: 'mouse-down',
    MOUSE_MOVE: 'mouse-move',
    MOUSE_UP: 'mouse-up',
    MOUSE_WHEEL: 'mouse-wheel',
    KEY_DOWN: 'key-down',
    KEY_UP: 'key-up',
  },
};
export const input = {
  on(type, cb, target) {
    if (!inputListeners.has(type)) inputListeners.set(type, []);
    inputListeners.get(type).push({ cb, target });
  },
  once(type, cb, target) {
    const wrap = (...args) => {
      inputListeners.set(type, (inputListeners.get(type) || []).filter((l) => l.cb !== wrap));
      cb.apply(target, args);
    };
    this.on(type, wrap, target);
  },
  off(type, cb, target) {
    const list = inputListeners.get(type);
    if (!list) return;
    inputListeners.set(type, list.filter((l) => !(l.cb === cb && (target === undefined || l.target === target))));
  },
  emit(type, event) {
    for (const l of (inputListeners.get(type) || []).slice()) l.cb.call(l.target, event);
  },
};

export class EventTouch {
  constructor(x = 0, y = 0) {
    this._location = new Vec2(x, y);
    this._uiLocation = new Vec2(x, y);
    this._delta = new Vec2(0, 0);
    this._uiDelta = new Vec2(0, 0);
    this._touches = [this];
    this._target = null;
    this._currentTarget = null;
    this._id = 0;
  }
  getLocationX() { return this._location.x; }
  getLocationY() { return this._location.y; }
  getLocation() { return this._location.clone(); }
  getUILocation() { return this._uiLocation.clone(); }
  getUIDelta() { return this._uiDelta.clone(); }
  getDelta() { return this._delta.clone(); }
  getTouches() { return this._touches; }
  getTouch() { return this; }
  getID() { return this._id; }
  getCurrentTarget() { return this._currentTarget; }
  getTarget() { return this._target; }
  setLocation(x, y) { this._location.set(x, y); this._uiLocation.set(x, y); }
  setDelta(x, y) { this._delta.set(x, y); this._uiDelta.set(x, y); }
}

export class EventMouse {
  constructor(x = 0, y = 0) {
    this._location = new Vec2(x, y);
    this._uiLocation = new Vec2(x, y);
    this._scrollY = -1;
    this._button = 0;
    this._target = null;
  }
  getLocationX() { return this._location.x; }
  getLocationY() { return this._location.y; }
  getUILocation() { return this._uiLocation.clone(); }
  getScrollY() { return this._scrollY; }
  setScrollY(v) { this._scrollY = v; }
  getButton() { return this._button; }
  getTarget() { return this._target; }
}
EventMouse.EventType = { MOUSE_DOWN: 'mouse-down', MOUSE_MOVE: 'mouse-move', MOUSE_UP: 'mouse-up', MOUSE_WHEEL: 'mouse-wheel' };

// ---------------------------------------------------------------------------
// 3D 物理 / 射线
// ---------------------------------------------------------------------------
export class Ray {
  constructor(ox = 0, oy = 0, oz = 0, dx = 0, dy = 0, dz = -1) {
    this.o = new Vec3(ox, oy, oz);
    this.d = new Vec3(dx, dy, dz);
  }
}
export const geometry = { Ray };

class PhysicsSystemMock {
  constructor() {
    this.raycastClosestResult = { hit: false };
    this.lastRay = null;
  }
  raycastClosest(ray, mask, maxDistance, query) {
    this.lastRay = ray;
    const next = __mock.raycastQueue.length ? __mock.raycastQueue.shift() : { hit: false };
    this.raycastClosestResult = next;
    return !!next.hit;
  }
  reset() {
    __mock.raycastQueue.length = 0;
    this.raycastClosestResult = { hit: false };
  }
}
export const PhysicsSystem = { instance: new PhysicsSystemMock() };

// ---------------------------------------------------------------------------
// 资源系统 / 系统信息
// ---------------------------------------------------------------------------
export const assetManager = {
  loadBundle(name, opts, cb) {
    if (typeof opts === 'function') { cb = opts; opts = undefined; }
    __mock.loadBundleCalls.push(name);
    const bundle = __mock.bundles.get(name);
    if (!bundle) {
      cb && cb(new Error(`bundle not found: ${name}`));
      return;
    }
    cb && cb(null, bundle);
  },
  getBundle(name) { return __mock.bundles.get(name) || null; },
  loadRemote() {},
  releaseAsset() {},
};

export const resources = {
  name: 'resources',
  load(path, type, cb) {
    if (typeof type === 'function' && cb === undefined) { cb = type; type = null; }
    const b = __mock.bundles.get('resources');
    if (!b) { cb && cb(new Error('resources bundle missing')); return; }
    b.load(path, type, cb);
  },
  get(path, type) { return null; },
  preload() {},
};

const platformInfo = {
  platform: 'DESKTOP',
  Platform: {
    EDITOR_PAGE: 'EDITOR_PAGE',
    EDITOR_CORE: 'EDITOR_CORE',
    MOBILE_BROWSER: 'MOBILE_BROWSER',
    DESKTOP_BROWSER: 'DESKTOP_BROWSER',
    WECHAT_GAME: 'WECHAT_GAME',
    BYTEDANCE_MINI_GAME: 'BYTEDANCE_MINI_GAME',
    NATIVE: 'NATIVE',
    UNKNOWN: 'UNKNOWN',
  },
  isNative: false,
  isBrowser: true,
  localStorage: {
    getItem(key) { return storageMap.has(key) ? storageMap.get(key) : null; },
    setItem(key, val) { storageMap.set(String(key), String(val)); },
    removeItem(key) { storageMap.delete(key); },
    clear() { storageMap.clear(); },
    get length() { return storageMap.size; },
  },
  get storage() { return this.localStorage; },
};
export const sys = platformInfo;
sys.os = 'Windows';

export const director = {
  getScene() { return __mock.scene; },
  addPersistRootNode() {},
  removePersistRootNode() {},
};
export class Game {
  static EVENT_HIDE = 'game_on_hide';
  static EVENT_SHOW = 'game_on_show';
}

export const game = {
  frameRate: 60,
  deltaTime: 1 / 60,
  on(event, cb) {
    if (typeof cb !== 'function') return;
    const list = gameListeners.get(event) || [];
    if (list.indexOf(cb) < 0) list.push(cb);
    gameListeners.set(event, list);
  },
  off(event, cb) {
    const list = gameListeners.get(event);
    if (!list) return;
    const i = list.indexOf(cb);
    if (i >= 0) list.splice(i, 1);
  },
  emit(event, ...args) {
    const list = (gameListeners.get(event) || []).slice();
    list.forEach((cb) => cb(...args));
  },
};

export const profiler = {
  showStats() {
    __mock.profilerShowing = true;
    __mock.profilerShowCalls++;
  },
  hideStats() {
    __mock.profilerShowing = false;
  },
  isShowingStats() {
    return !!__mock.profilerShowing;
  },
};

export const utils = {
  MeshUtils: {
    createMesh(opts) {
      const mesh = {
        opts,
        destroyed: false,
        destroy() {
          this.destroyed = true;
        },
      };
      __mock.createdMeshes.push(mesh);
      return mesh;
    },
  },
};

// 兼容默认导入/命名空间导入时访问 __mock
export default {
  __mock,
  _decorator,
  CCString,
  CCInteger,
  CCFloat,
  CCBoolean,
  Enum,
  Component,
  Node,
  Vec2,
  Vec3,
  Quat,
  Color,
  Rect,
  Size,
  UITransform,
  Label,
  Sprite,
  SpriteRenderer,
  Button,
  Widget,
  Layout,
  BlockInputEvents,
  ProgressBar,
  Canvas,
  Mask,
  Graphics,
  MeshRenderer,
  SkinnedMeshRenderer,
  utils,
  Animation,
  SkeletalAnimation,
  AudioClip,
  AudioSource,
  Material,
  ImageAsset,
  Texture2D,
  RigidBody,
  BoxCollider,
  CapsuleCollider,
  Camera,
  Prefab,
  JsonAsset,
  instantiate,
  tween,
  Tween,
  input,
  Input,
  EventTouch,
  EventMouse,
  Ray,
  geometry,
  PhysicsSystem,
  assetManager,
  resources,
  sys,
  director,
  game,
  Game,
  profiler,
  find,
  isValid,
};

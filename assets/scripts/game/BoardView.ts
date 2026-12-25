// 3D 棋盘表现层：关卡装配、点击射线、动画编排、表现方法
import {
  _decorator,
  Camera,
  Component,
  EventTouch,
  find,
  geometry,
  Input,
  input,
  instantiate,
  Node,
  Prefab,
  SpriteRenderer,
  tween,
  Tween,
  Vec3,
} from 'cc';
import { AssetsManager } from '../core/AssetsManager';
import { CAR_SPECS } from './CarSpecs';
import { CarArrowOverlay } from './CarArrowOverlay';
import { CarView } from './CarView';
import { CarMovePoint, EXIT_MAX_DURATION, EXIT_MIN_DURATION, EXIT_SPEED, durationFor } from './CarView';
import { GarageView } from './GarageView';
import { LEVEL_ORIGIN, PARKING_GROUND_Y, PARKING_ROT_Y } from './GameConstants';
import { getQuality } from './PerfConfig';
import { GameModel, CarState } from './GameModel';
import { CarRoutePoint, planExitRoute, planParkingRoute, pointInObb } from './GameRules';
import { CarColor, LevelConfig, ParkingSlotState } from './GameTypes';
import { ParkingsView } from './ParkingsView';
import { RoleLine } from './RoleLine';
import { RoleView } from './RoleView';

const { ccclass } = _decorator;

// 车位点选 OBB 容差（与车位贴图/车位间距对齐；视觉验收后可微调）
const SLOT_HALF_WIDTH = 1.1;
const SLOT_HALF_LEN = 2.0;
const CAR_HIT_MARGIN = 0.2;
const RAY_EPS = 1e-6;

export interface BoardCallbacks {
  onCarTap: (carId: string) => void;
  onParkingTap: (index: number) => void;
  onRoleReady: () => void;
  onDispenseDone: (carId: string) => void;
  onMoveDone: (carId: string) => void;
  onExitDone: (carId: string) => void;
  onHelicopterDone: (carId: string) => void;
}

export interface BoardDeps {
  levelsRoot: Node | null;
  rolesRoot: Node | null;
  parkingsRoot: Node | null;
  camera: Camera | null;
  helicopterRoot: Node | null;
  callbacks?: Partial<BoardCallbacks>;
  interactionGuard?: () => boolean;
}

interface CarEntry {
  node: Node;
  view: CarView;
  type: string;
}

@ccclass('BoardView')
export class BoardView extends Component {
  private _levelsRoot: Node | null = null;
  private _rolesRoot: Node | null = null;
  private _parkingsRoot: Node | null = null;
  private _helicopterRoot: Node | null = null;
  private _camera: Camera | null = null;
  private _guard: (() => boolean) | null = null;
  private _callbacks: Partial<BoardCallbacks> = {};

  private _model: GameModel | null = null;
  private _carViews = new Map<string, CarEntry>();
  private _nodeToCarId = new Map<Node, string>();
  private _garageViews = new Map<string, GarageView>();
  private _parkingsView = new ParkingsView();
  private _roleLine: RoleLine | null = null;
  private _prefabs: Record<string, Prefab> = {};
  private _charPrefab: Prefab | null = null;
  private _prefabsReady = false;
  // 车顶箭头改由 UI Sprite 层绘制（合批降 DrawCall）；_arrowFrame 为原 3D 箭头的 SpriteFrame
  private _arrowOverlay = new CarArrowOverlay();
  private _arrowFrame: any = null;
  // 对象池：车按车型复用、角色按队列复用，避免每次进关重复 instantiate 大量节点
  private _poolRoot: Node | null = null;
  private _carPool: Record<string, Node[]> = {};
  private _rolePool: Node[] = [];

  private _buildToken = 0;
  private _animating = false;
  private _choosingVip = false;
  private _inputBound = false;

  // -------------------------------------------------------------------------
  // 绑定与生命周期
  // -------------------------------------------------------------------------
  bind(deps: BoardDeps): void {
    this._levelsRoot = deps.levelsRoot || null;
    this._rolesRoot = deps.rolesRoot || null;
    this._parkingsRoot = deps.parkingsRoot || null;
    this._camera = deps.camera || null;
    this._helicopterRoot = deps.helicopterRoot || null;
    if (deps.callbacks) this._callbacks = Object.assign({}, this._callbacks, deps.callbacks);
    if (deps.interactionGuard) this._guard = deps.interactionGuard;
    this._parkingsView.bind(this._parkingsRoot);
    if (!this._inputBound) {
      input.on(Input.EventType.TOUCH_START, this.onTouchStart, this);
      this._inputBound = true;
    }
  }

  setInteractionGuard(fn: (() => boolean) | null): void {
    this._guard = fn;
  }

  setChoosingVip(choosing: boolean): void {
    this._choosingVip = !!choosing;
  }

  onDestroy(): void {
    this._buildToken++;
    if (this._inputBound) {
      input.off(Input.EventType.TOUCH_START, this.onTouchStart, this);
      this._inputBound = false;
    }
    this._destroyLevelNodes();
    this._carViews.clear();
    this._nodeToCarId.clear();
    this._garageViews.clear();
    if (this._roleLine) {
      this._roleLine.clear();
      this._roleLine = null;
    }
    if (this._poolRoot && this._poolRoot.isValid) this._poolRoot.destroy();
    this._poolRoot = null;
    this._carPool = {};
    this._rolePool = [];
    this._arrowOverlay.destroy();
  }

  // -------------------------------------------------------------------------
  // 对象池（跨关卡复用车辆/角色节点）
  // -------------------------------------------------------------------------
  private _ensurePoolRoot(): Node | null {
    if (this._poolRoot && this._poolRoot.isValid) return this._poolRoot;
    if (!this.node || !this.node.isValid) return null;
    const root = new Node('BoardPool');
    root.active = false;
    this.node.addChild(root);
    this._poolRoot = root;
    return root;
  }

  private _stopTweens(node: Node): void {
    const t: any = Tween;
    if (t && typeof t.stopAllByTarget === 'function') {
      try {
        t.stopAllByTarget(node);
      } catch (e) {
        /* ignore */
      }
    }
  }

  private _takePooledCar(type: string): Node | null {
    const list = this._carPool[type];
    if (!list) return null;
    while (list.length > 0) {
      const node = list.pop() as Node;
      if (node && node.isValid) return node;
    }
    return null;
  }

  private _recycleCarNode(node: Node, type: string): void {
    if (!node || !node.isValid) return;
    this._stopTweens(node);
    // 清空已入座的乘客节点，避免复用时带到新车；
    // 注意 Seets 的直接子节点是座位锚点（Cube/Cube-001...），乘客挂在锚点下面，不能误删座位锚点
    const seats = node.getChildByName('Seets');
    if (seats) {
      for (let i = 0; i < seats.children.length; i++) {
        const seat = seats.children[i];
        if (!seat || !seat.isValid) continue;
        for (let j = seat.children.length - 1; j >= 0; j--) {
          const passenger = seat.children[j];
          if (!passenger || !passenger.isValid) continue;
          passenger.removeFromParent();
          passenger.destroy();
        }
      }
    }
    const root = this._ensurePoolRoot();
    if (!root) {
      node.destroy();
      return;
    }
    const list = this._carPool[type] || (this._carPool[type] = []);
    node.setParent(root, false);
    node.active = false;
    list.push(node);
  }

  private _recycleRoleNode(node: Node): void {
    if (!node || !node.isValid) return;
    this._stopTweens(node);
    const root = this._ensurePoolRoot();
    if (!root || this._rolePool.length >= getQuality().maxVisibleRoles) {
      node.destroy();
      return;
    }
    node.setParent(root, false);
    node.active = false;
    this._rolePool.push(node);
  }

  private _recycleAllCars(): void {
    this._carViews.forEach((entry) => {
      if (entry.node && entry.node.isValid) this._recycleCarNode(entry.node, entry.type);
    });
    this._carViews.clear();
    this._nodeToCarId.clear();
    this._garageViews.clear();
  }

  // -------------------------------------------------------------------------
  // 资源缓存 / 预热（进入关卡前提前实例化节点池）
  // -------------------------------------------------------------------------
  private async _ensurePrefabs(): Promise<boolean> {
    if (this._prefabsReady && this._charPrefab && RoleView.hasAllMaterials()) return true;
    const loaded = await Promise.all([
      AssetsManager.loadPrefab('CarColorsCars', 'Sedan'),
      AssetsManager.loadPrefab('CarColorsCars', 'Bus'),
      AssetsManager.loadPrefab('CarColorsCars', 'Minivan'),
      AssetsManager.loadPrefab('CarColorsCars', 'carbox'),
      AssetsManager.loadPrefab('CarColorsCharacter', 'character_man'),
      RoleView.preloadMaterials(),
    ]);
    if (!this.node || !this.node.isValid) return false;
    this._prefabs = {
      Sedan: loaded[0] as Prefab,
      Bus: loaded[1] as Prefab,
      Minivan: loaded[2] as Prefab,
      carbox: loaded[3] as Prefab,
    };
    this._charPrefab = loaded[4] as Prefab;
    this._prefabsReady = true;
    return true;
  }

  /** 真机/浏览器下用 setTimeout 让出帧；Node 测试环境保持同步，避免遗留计时器污染用例 */
  private _shouldYieldFrame(): boolean {
    const g: any = globalThis as any;
    const proc = g ? g.process : null;
    if (proc && proc.versions && proc.versions.node) return false;
    return typeof setTimeout === 'function';
  }

  private _instantiatePooledCar(type: string): Node | null {
    const prefab = this._prefabs[type];
    if (!prefab) return null;
    const root = this._ensurePoolRoot();
    if (!root) return null;
    const node = instantiate(prefab) as Node | null;
    if (!node) return null;
    node.name = `car_pool_${type}`;
    node.active = false;
    if (!node.getComponent(CarView)) node.addComponent(CarView);
    node.setParent(root, false);
    const list = this._carPool[type] || (this._carPool[type] = []);
    list.push(node);
    return node;
  }

  private _instantiatePooledRole(): Node | null {
    if (!this._charPrefab || this._rolePool.length >= getQuality().maxVisibleRoles) return null;
    const root = this._ensurePoolRoot();
    if (!root) return null;
    const node = instantiate(this._charPrefab) as Node | null;
    if (!node) return null;
    node.name = 'role';
    node.active = false;
    if (!node.getComponent(RoleView)) node.addComponent(RoleView);
    node.setParent(root, false);
    this._rolePool.push(node);
    return node;
  }

  /**
   * 预热指定关卡所需的对象池节点（只补建缺口）：
   * - 统计自由车 + 车库车各车型数量与可见角色数（min(31, 总座位数)）；
   * - 扣减当前池中有效节点 + 场上仍会回池的节点（_carViews / _roleLine）；
   * - 真机/浏览器下每 8 个任务让出一帧并回报进度；切关（_buildToken 变化）立即中止。
   */
  async prewarmLevel(config: LevelConfig, onProgress?: (done: number, total: number) => void): Promise<void> {
    if (!config) return;
    const epoch = this._buildToken;
    const ok = await this._ensurePrefabs();
    if (!ok || this._buildToken !== epoch || !this.node || !this.node.isValid) return;

    const needCars: Record<string, number> = {};
    let totalSeats = 0;
    const collectCar = (type: string): void => {
      needCars[type] = (needCars[type] || 0) + 1;
      const spec = CAR_SPECS[type as keyof typeof CAR_SPECS];
      if (spec) totalSeats += spec.seats;
    };
    for (let i = 0; i < config.cars.length; i++) collectCar(config.cars[i].type);
    const garages = config.garages || [];
    for (let gi = 0; gi < garages.length; gi++) {
      const cars = garages[gi].cars || [];
      for (let ci = 0; ci < cars.length; ci++) collectCar(cars[ci].type);
    }
    const needRoles = Math.min(getQuality().maxVisibleRoles, totalSeats);

    const availableCars: Record<string, number> = {};
    const carTypes = Object.keys(needCars);
    for (let ti = 0; ti < carTypes.length; ti++) {
      const type = carTypes[ti];
      let count = 0;
      const list = this._carPool[type];
      if (list) {
        for (let i = 0; i < list.length; i++) {
          if (list[i] && list[i].isValid) count++;
        }
      }
      availableCars[type] = count;
    }
    this._carViews.forEach((entry) => {
      if (entry.node && entry.node.isValid) {
        availableCars[entry.type] = (availableCars[entry.type] || 0) + 1;
      }
    });

    let availableRoles = 0;
    for (let i = 0; i < this._rolePool.length; i++) {
      if (this._rolePool[i] && this._rolePool[i].isValid) availableRoles++;
    }
    if (this._roleLine) availableRoles += this._roleLine.count;

    const tasks: Array<{ kind: 'car'; type: string } | { kind: 'role' }> = [];
    for (let ti = 0; ti < carTypes.length; ti++) {
      const type = carTypes[ti];
      const deficit = needCars[type] - (availableCars[type] || 0);
      for (let i = 0; i < deficit; i++) tasks.push({ kind: 'car', type });
    }
    const roleDeficit = Math.max(0, needRoles - availableRoles);
    for (let i = 0; i < roleDeficit; i++) tasks.push({ kind: 'role' });

    const total = tasks.length;
    if (total === 0) {
      if (onProgress) onProgress(0, 0);
      return;
    }

    const CHUNK = 8;
    const shouldYield = total > CHUNK && this._shouldYieldFrame();
    const yieldFrame = (): Promise<void> =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });

    for (let i = 0; i < total; i++) {
      if (this._buildToken !== epoch || !this.node || !this.node.isValid) return;
      const task = tasks[i];
      if (task.kind === 'car') this._instantiatePooledCar(task.type);
      else this._instantiatePooledRole();
      const done = i + 1;
      if (!shouldYield) {
        if (done === total && onProgress) onProgress(done, total);
      } else if (done % CHUNK === 0 || done === total) {
        if (onProgress) onProgress(done, total);
        if (done < total) await yieldFrame();
      }
    }
  }

  // -------------------------------------------------------------------------
  // 关卡装配 / 清理
  // -------------------------------------------------------------------------
  async buildLevel(config: LevelConfig, model: GameModel, callbacks?: Partial<BoardCallbacks>): Promise<void> {
    const token = ++this._buildToken;
    this._model = model;
    if (callbacks) this._callbacks = Object.assign({}, this._callbacks, callbacks);

    // 预制体/材质首次加载后缓存：后续切关/重开直接同步复用，避免每次进关重复异步等待
    if (!this._prefabsReady || !this._charPrefab || !RoleView.hasAllMaterials()) {
      const ok = await this._ensurePrefabs();
      // 过期构建直接丢弃（切关/重开/关闭）
      if (!ok || token !== this._buildToken) return;
    }

    this._resetBoard();
    const levelsRoot = this._levelsRoot;

    // 自由车
    if (levelsRoot) {
      for (let i = 0; i < model.cars.length; i++) {
        const car = model.cars[i];
        if (car.garageId) continue;
        const created = this._createCarNode(car);
        if (!created) continue;
        levelsRoot.addChild(created.node);
        created.node.setPosition(car.x, 0, car.z);
        created.node.setRotationFromEuler(0, car.rotY, 0);
        this._registerCar(car.id, created.node, created.view, created.type);
      }
    }

    // 车库
    if (levelsRoot) {
      for (let gi = 0; gi < model.garages.length; gi++) {
        const garage = model.garages[gi];
        const gPrefab = this._prefabs['carbox'];
        if (!gPrefab) continue;
        const gNode = instantiate(gPrefab) as Node | null;
        if (!gNode) continue;
        const gv = gNode.addComponent(GarageView);
        levelsRoot.addChild(gNode);
        gNode.setPosition(garage.x, 0, garage.z);
        gNode.setRotationFromEuler(0, garage.rotY, 0);
        this._garageViews.set(garage.id, gv);
        let carIndex = 0;
        gv.init(garage, () => {
          const id = `${garage.id}_${carIndex}`;
          carIndex++;
          const mCar = model.getCar(id);
          if (!mCar) return null;
          const created = this._createCarNode(mCar);
          if (!created) return null;
          this._registerCar(id, created.node, created.view, created.type);
          return created.node;
        });
      }
    }

    // 乘客队列
    this._roleLine = new RoleLine({
      rolesRoot: this._rolesRoot,
      spawnRole: () => this._spawnRoleNode(),
      recycleRole: (node) => this._recycleRoleNode(node),
      onFrontReady: () => {
        if (this._callbacks.onRoleReady) this._callbacks.onRoleReady();
      },
    });
    this._roleLine.sync(model.roleQueue);
  }

  private _createCarNode(car: CarState): CarEntry | null {
    const prefab = this._prefabs[car.type];
    if (!prefab) {
      console.warn('[BoardView] 缺少车辆预制体:', car.type);
      return null;
    }
    let node = this._takePooledCar(car.type);
    if (!node) node = instantiate(prefab) as Node | null;
    if (!node) return null;
    node.name = `car_${car.id}`;
    node.active = true;
    node.setRotationFromEuler(0, 0, 0);
    this._prepareCarArrow(node);
    const view = node.getComponent(CarView) || node.addComponent(CarView);
    view.init(car);
    return { node, view, type: car.type };
  }

  /** 记录箭头 SpriteFrame 并关闭原 3D SpriteRenderer 渲染（箭头改由 UI 层 CarArrowOverlay 绘制） */
  private _prepareCarArrow(node: Node): void {
    const arrow = node ? node.getChildByName('arrow') : null;
    if (!arrow) return;
    const sr = arrow.getComponent(SpriteRenderer);
    if (!sr) return;
    if (!this._arrowFrame && sr.spriteFrame) this._arrowFrame = sr.spriteFrame;
    sr.enabled = false;
  }

  private _syncArrows(): void {
    const uiRoot = find('UI');
    this._arrowOverlay.sync(this._carViews.values(), this._camera, uiRoot, this._arrowFrame);
  }

  lateUpdate(): void {
    this._syncArrows();
  }

  private _registerCar(carId: string, node: Node, view: CarView, type: string): void {
    this._carViews.set(carId, { node, view, type });
    this._nodeToCarId.set(node, carId);
  }

  private _spawnRoleNode(): Node | null {
    let node: Node | null = null;
    while (this._rolePool.length > 0) {
      const pooled = this._rolePool.pop() as Node;
      if (pooled && pooled.isValid) {
        node = pooled;
        break;
      }
    }
    if (!node) {
      if (!this._charPrefab) return null;
      node = instantiate(this._charPrefab) as Node | null;
      if (!node) return null;
    }
    node.name = 'role';
    node.active = true;
    node.setRotationFromEuler(0, 0, 0);
    node.setScale(1, 1, 1);
    return node;
  }

  private _destroyLevelNodes(): void {
    if (this._levelsRoot && this._levelsRoot.isValid) {
      this._levelsRoot.destroyAllChildren();
    }
  }

  private _resetBoard(): void {
    // 先把车辆节点回收到对象池（从 Levels/车位/车库中摘出），再销毁剩余关卡节点
    this._arrowOverlay.hideAll();
    this._recycleAllCars();
    this._destroyLevelNodes();
    if (this._roleLine) {
      this._roleLine.clear();
      this._roleLine = null;
    }
    this._parkingsView.bind(this._parkingsRoot);
    this._parkingsView.resetAll();
    this._animating = false;
  }

  clearLevel(): void {
    this._buildToken++;
    this._arrowOverlay.hideAll();
    this._recycleAllCars();
    this._destroyLevelNodes();
    if (this._roleLine) {
      this._roleLine.clear();
      this._roleLine = null;
    }
    this._parkingsView.resetAll();
    this._animating = false;
    this._model = null;
  }

  // -------------------------------------------------------------------------
  // 点击输入（射线）
  // -------------------------------------------------------------------------
  private onTouchStart(event: EventTouch): void {
    if (this._guard && this._guard()) return;
    if (this._animating) return;
    if (!event) return;
    this.handleTouch(event.getLocationX(), event.getLocationY());
  }

  handleTouch(x: number, y: number): void {
    if (this._guard && this._guard()) return;
    if (this._animating) return;
    if (!this._camera || !this.node || !this.node.isValid) return;
    const ray = new geometry.Ray();
    try {
      this._camera.screenPointToRay(x, y, ray);
    } catch (e) {
      return;
    }
    // 纯数学点选：相机射线与地面 y=PARKING_GROUND_Y 求交（不再依赖 3D 物理射线）
    const dy = ray.d ? ray.d.y : 0;
    if (Math.abs(dy) < RAY_EPS) return;
    const t = (PARKING_GROUND_Y - ray.o.y) / dy;
    if (!(t > 0)) return;
    const hitX = ray.o.x + ray.d.x * t;
    const hitZ = ray.o.z + ray.d.z * t;

    const lw = this._levelsRoot ? this._levelsRoot.getWorldPosition() : new Vec3(0, 0, 0);
    const lx = hitX - lw.x;
    const lz = hitZ - lw.z;
    const model = this._model;

    // 1. 先判车位（选直升机目标时不响应车位；命中车位后直接 return，不再判车）
    if (!this._choosingVip) {
      let hitSlot = -1;
      for (let i = 0; i < 8; i++) {
        const anchor = this._parkingsView.getAnchorWorldPos(i);
        if (
          pointInObb(lx, lz, {
            x: anchor.x - lw.x,
            z: anchor.z - lw.z,
            halfWidth: SLOT_HALF_WIDTH,
            halfLen: SLOT_HALF_LEN,
            rotY: PARKING_ROT_Y,
          })
        ) {
          hitSlot = i;
          break;
        }
      }
      if (hitSlot >= 0) {
        if (hitSlot >= 4 && hitSlot <= 6) {
          const p = model ? model.parkings[hitSlot] : null;
          if (p && p.state === 'locked' && this._callbacks.onParkingTap) {
            this._callbacks.onParkingTap(hitSlot);
          }
        }
        return;
      }
    }

    // 2. 再判场上车辆（state='board'），多辆命中取离点击点最近的一辆
    if (model) {
      let bestId: string | null = null;
      let bestDist = Infinity;
      for (let i = 0; i < model.cars.length; i++) {
        const car = model.cars[i];
        if (!car || car.state !== 'board') continue;
        const spec = CAR_SPECS[car.type as keyof typeof CAR_SPECS];
        if (!spec) continue;
        if (
          !pointInObb(
            lx,
            lz,
            {
              x: car.x,
              z: car.z,
              halfWidth: spec.halfWidth,
              halfLen: spec.halfLen,
              rotY: car.rotY,
              colliderCenterZ: spec.colliderCenterZ,
            },
            CAR_HIT_MARGIN
          )
        ) {
          continue;
        }
        const dx = lx - car.x;
        const dz = lz - car.z;
        const dist = dx * dx + dz * dz;
        if (dist < bestDist) {
          bestDist = dist;
          bestId = car.id;
        }
      }
      if (bestId && this._callbacks.onCarTap) this._callbacks.onCarTap(bestId);
    }
  }

  // -------------------------------------------------------------------------
  // 表现方法（由 GamePage 按模型结果 / 事件调用）
  // -------------------------------------------------------------------------
  playBlocked(carId: string, pushDistance: number): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) return;
    entry.view.playBlocked(pushDistance);
  }

  private _levelsWorldPosition(): Vec3 {
    if (this._levelsRoot && this._levelsRoot.isValid) {
      const p = this._levelsRoot.getWorldPosition();
      return new Vec3(p.x, p.y, p.z);
    }
    return new Vec3(LEVEL_ORIGIN.x, PARKING_GROUND_Y, LEVEL_ORIGIN.z);
  }

  /** 把 Levels 局部路线点转为世界坐标（y 固定放在地面高度，带可选 rotY） */
  private _routeToWorld(points: CarRoutePoint[], levelsWorld: Vec3): CarMovePoint[] {
    const out: CarMovePoint[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const v = new Vec3(levelsWorld.x + p.x, PARKING_GROUND_Y, levelsWorld.z + p.z) as CarMovePoint;
      if (typeof p.rotY === 'number') v.rotY = p.rotY;
      out.push(v);
    }
    return out;
  }

  playMoveToParking(carId: string, slotIndex: number, onDone?: () => void): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const token = this._buildToken;
    const node = entry.node;
    const anchor = this._parkingsView.getAnchorWorldPos(slotIndex);
    const levelsWorld = this._levelsWorldPosition();
    const slotLocal = { x: anchor.x - levelsWorld.x, z: anchor.z - levelsWorld.z };
    const car = this._model ? this._model.getCar(carId) : undefined;
    const localRoute = car
      ? planParkingRoute({ x: car.x, z: car.z, rotY: car.rotY }, slotLocal)
      : [{ x: slotLocal.x, z: slotLocal.z }];
    const points = this._routeToWorld(localRoute, levelsWorld);

    this._animating = true;
    entry.view.playMove(
      points,
      () => {
        // 过期构建（切关/重开/关闭）的回调直接丢弃，避免污染新关卡
        if (token !== this._buildToken) return;
        this._animating = false;
        if (this._parkingsView.getSlotNode(slotIndex)) {
          this._parkingsView.addCarNode(slotIndex, node);
        }
        if (entry.view && entry.view.node) entry.view.setParkedVisual();
        if (this.node && this.node.isValid && onDone) onDone();
      },
      { finalRotY: PARKING_ROT_Y }
    );
  }

  playBoardRole(carId: string, seatIndex: number, onDone?: () => void): void {
    const token = this._buildToken;
    const entry = this._carViews.get(carId);
    const roleNode = this._roleLine ? this._roleLine.consumeFront() : null;
    if (!entry || !entry.node || !entry.view) {
      if (roleNode && roleNode.isValid) roleNode.destroy();
      if (onDone) onDone();
      return;
    }
    entry.view.addPassenger(roleNode, seatIndex, () => {
      if (token !== this._buildToken) return;
      if (onDone) onDone();
    });
  }

  playCarExit(carId: string, onDone?: () => void): void {
    const token = this._buildToken;
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) {
      this._carViews.delete(carId);
      if (onDone) onDone();
      return;
    }
    const levelsWorld = this._levelsWorldPosition();
    const wp = entry.node.getWorldPosition();
    const localSlot = { x: wp.x - levelsWorld.x, z: wp.z - levelsWorld.z };
    const exitRoute = this._routeToWorld(planExitRoute(localSlot), levelsWorld);
    entry.view.playExit(() => {
      if (token !== this._buildToken) return;
      const n = entry.node;
      this._carViews.delete(carId);
      this._nodeToCarId.delete(n);
      if (n && n.isValid) n.destroy();
      if (this.node && this.node.isValid && onDone) onDone();
    }, exitRoute);
  }

  playGarageDispense(garageId: string, carId: string, remaining: number, onDone?: () => void): void {
    const token = this._buildToken;
    const gv = this._garageViews.get(garageId);
    if (gv) gv.setNumber(remaining);
    const entry = this._carViews.get(carId);
    if (!gv || !entry || !entry.node || !entry.node.isValid) {
      if (onDone) onDone();
      return;
    }
    gv.playDispense(entry.node, () => {
      if (token !== this._buildToken) return;
      if (this.node && this.node.isValid && onDone) onDone();
    });
  }

  playHelicopter(carId: string, onDone?: () => void): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const token = this._buildToken;
    const node = entry.node;
    const target = this._parkingsView.getAnchorWorldPos(7);
    const land = new Vec3(target.x, PARKING_GROUND_Y, target.z);
    const heli = this._helicopterRoot;
    const carWp = node.getWorldPosition();
    const heliDist = Math.hypot(land.x - carWp.x, land.y - carWp.y, land.z - carWp.z);
    const heliDur = durationFor(heliDist, EXIT_SPEED, EXIT_MIN_DURATION, EXIT_MAX_DURATION);
    if (heli) {
      heli.active = true;
      const home = heli.getWorldPosition();
      tween(heli)
        .to(heliDur * 0.5, { worldPosition: carWp }, { easing: 'sineInOut' })
        .to(heliDur * 0.5, { worldPosition: new Vec3(land.x, land.y + 1, land.z) }, { easing: 'sineInOut' })
        .call(() => {
          if (heli && heli.isValid) {
            heli.setWorldPosition(home.x, home.y, home.z);
            heli.active = false;
          }
        })
        .start();
    }
    this._animating = true;
    tween(node)
      .to(heliDur, { worldPosition: land }, { easing: 'sineInOut' })
      .call(() => {
        if (token !== this._buildToken) return;
        this._animating = false;
        this._parkingsView.addCarNode(7, node);
        if (entry.view && entry.view.node) entry.view.setParkedVisual();
        if (this.node && this.node.isValid && onDone) onDone();
      })
      .start();
  }

  applyCarColors(changes: Array<{ carId: string; color: CarColor }>): void {
    if (!changes) return;
    for (let i = 0; i < changes.length; i++) {
      const ch = changes[i];
      const entry = this._carViews.get(ch.carId);
      if (entry && entry.node && entry.node.isValid) entry.view.setColor(ch.color);
    }
  }

  refreshRoles(queue: CarColor[]): void {
    if (this._roleLine) this._roleLine.sync(queue);
  }

  setSlotState(index: number, state: ParkingSlotState): void {
    this._parkingsView.setState(index, state);
  }

  tick(dt: number): void {
    if (this._roleLine) this._roleLine.update(dt);
  }

  // -------------------------------------------------------------------------
  // 查询（GamePage / 测试）
  // -------------------------------------------------------------------------
  getCarNode(carId: string): Node | null {
    const entry = this._carViews.get(carId);
    return entry && entry.node && entry.node.isValid ? entry.node : null;
  }

  getCarView(carId: string): CarView | null {
    const entry = this._carViews.get(carId);
    return entry ? entry.view : null;
  }

  getGarageView(garageId: string): GarageView | null {
    return this._garageViews.get(garageId) || null;
  }

  getRoleLine(): RoleLine | null {
    return this._roleLine;
  }

  isRoleFrontReady(): boolean {
    return !!this._roleLine && this._roleLine.isFrontReady();
  }

  getParkingsView(): ParkingsView {
    return this._parkingsView;
  }

  isAnimating(): boolean {
    return this._animating;
  }
}

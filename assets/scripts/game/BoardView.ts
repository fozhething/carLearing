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
  PhysicsSystem,
  Prefab,
  tween,
  Vec3,
} from 'cc';
import { AssetsManager } from '../core/AssetsManager';
import { CAR_SPECS } from './CarSpecs';
import { CarView } from './CarView';
import { GarageView } from './GarageView';
import { ROAD_BOUNDS } from './GameConstants';
import { GameModel, CarState } from './GameModel';
import { carForward, rayToBounds } from './GameRules';
import { CarColor, LevelConfig, ParkingSlotState } from './GameTypes';
import { ParkingsView } from './ParkingsView';
import { RoleLine } from './RoleLine';
import { RoleView } from './RoleView';

const { ccclass } = _decorator;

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
  }

  // -------------------------------------------------------------------------
  // 关卡装配 / 清理
  // -------------------------------------------------------------------------
  async buildLevel(config: LevelConfig, model: GameModel, callbacks?: Partial<BoardCallbacks>): Promise<void> {
    const token = ++this._buildToken;
    this._model = model;
    if (callbacks) this._callbacks = Object.assign({}, this._callbacks, callbacks);

    const loaded = await Promise.all([
      AssetsManager.loadPrefab('CarColorsCars', 'Sedan'),
      AssetsManager.loadPrefab('CarColorsCars', 'Bus'),
      AssetsManager.loadPrefab('CarColorsCars', 'Minivan'),
      AssetsManager.loadPrefab('CarColorsCars', 'carbox'),
      AssetsManager.loadPrefab('CarColorsCharacter', 'character_man'),
      RoleView.preloadMaterials(),
    ]);
    // 过期构建直接丢弃（切关/重开/关闭）
    if (token !== this._buildToken || !this.node || !this.node.isValid) return;

    this._prefabs = { Sedan: loaded[0] as Prefab, Bus: loaded[1] as Prefab, Minivan: loaded[2] as Prefab, carbox: loaded[3] as Prefab };
    this._charPrefab = loaded[4] as Prefab;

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
        this._registerCar(car.id, created.node, created.view);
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
          this._registerCar(id, created.node, created.view);
          return created.node;
        });
      }
    }

    // 乘客队列
    this._roleLine = new RoleLine({
      rolesRoot: this._rolesRoot,
      spawnRole: () => this._spawnRoleNode(),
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
    const node = instantiate(prefab) as Node | null;
    if (!node) return null;
    node.name = `car_${car.id}`;
    const view = node.addComponent(CarView);
    view.init(car);
    return { node, view };
  }

  private _registerCar(carId: string, node: Node, view: CarView): void {
    this._carViews.set(carId, { node, view });
    this._nodeToCarId.set(node, carId);
  }

  private _spawnRoleNode(): Node | null {
    if (!this._charPrefab) return null;
    const node = instantiate(this._charPrefab) as Node | null;
    if (!node) return null;
    node.name = 'role';
    return node;
  }

  private _destroyLevelNodes(): void {
    if (this._levelsRoot && this._levelsRoot.isValid) {
      this._levelsRoot.destroyAllChildren();
    }
  }

  private _resetBoard(): void {
    this._destroyLevelNodes();
    this._carViews.clear();
    this._nodeToCarId.clear();
    this._garageViews.clear();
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
    this._destroyLevelNodes();
    this._carViews.clear();
    this._nodeToCarId.clear();
    this._garageViews.clear();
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
    const physics: any = PhysicsSystem.instance;

    // 1. 先射车位（选直升机目标时不响应车位）
    if (!this._choosingVip) {
      if (physics.raycastClosest(ray, 1 << 2, 10000, true)) {
        const res = physics.raycastClosestResult;
        const cnode: Node | null = res && res.collider ? res.collider.node : null;
        const slotIndex = this._slotIndexOf(cnode);
        if (slotIndex >= 4 && slotIndex <= 6) {
          const model = this._model;
          const p = model ? model.parkings[slotIndex] : null;
          if (p && p.state === 'locked' && this._callbacks.onParkingTap) {
            this._callbacks.onParkingTap(slotIndex);
          }
        }
        return;
      }
    }

    // 2. 再射车辆
    if (physics.raycastClosest(ray, 1 << 1, 10000, true)) {
      const res = physics.raycastClosestResult;
      const cnode: Node | null = res && res.collider ? res.collider.node : null;
      const carId = this._carIdOfNode(cnode);
      if (carId && this._callbacks.onCarTap) this._callbacks.onCarTap(carId);
    }
  }

  private _slotIndexOf(node: Node | null): number {
    let cur: Node | null = node;
    while (cur) {
      if (cur.parent && cur.parent === this._parkingsRoot) return cur.getSiblingIndex();
      cur = cur.parent;
    }
    return -1;
  }

  private _carIdOfNode(node: Node | null): string | null {
    let cur: Node | null = node;
    while (cur) {
      const id = this._nodeToCarId.get(cur);
      if (id) return id;
      cur = cur.parent;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // 表现方法（由 GamePage 按模型结果 / 事件调用）
  // -------------------------------------------------------------------------
  playBlocked(carId: string, pushDistance: number): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) return;
    entry.view.playBlocked(pushDistance);
  }

  playMoveToParking(carId: string, slotIndex: number, onDone?: () => void): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const node = entry.node;
    const anchor = this._parkingsView.getAnchorWorldPos(slotIndex);
    const points: Vec3[] = [];
    const car = this._model ? this._model.getCar(carId) : undefined;
    if (car && this._levelsRoot) {
      const fwd = carForward(car.rotY);
      const t = rayToBounds(car.x, car.z, fwd.x, fwd.z, ROAD_BOUNDS);
      const lw = this._levelsRoot.getWorldPosition();
      const exitWorld = new Vec3(lw.x + car.x + fwd.x * t, 0.1, lw.z + car.z + fwd.z * t);
      points.push(exitWorld);
      const cornerPath = exitWorld.z < 17 ? 'Scene/grounds/physicRoodTop/rightPoint' : 'Scene/grounds/physicRoodBottom/rightPoint';
      const cornerNode = find(cornerPath);
      if (cornerNode) {
        const cp = cornerNode.getWorldPosition();
        points.push(new Vec3(cp.x, 0.1, cp.z));
      }
    }
    points.push(new Vec3(anchor.x, 0.1, anchor.z));

    this._animating = true;
    entry.view.playMove(points, () => {
      this._animating = false;
      if (this._parkingsView.getSlotNode(slotIndex)) {
        this._parkingsView.addCarNode(slotIndex, node);
      }
      if (entry.view && entry.view.node) entry.view.setParkedVisual();
      if (this.node && this.node.isValid && onDone) onDone();
    });
  }

  playBoardRole(carId: string, seatIndex: number, onDone?: () => void): void {
    const entry = this._carViews.get(carId);
    const roleNode = this._roleLine ? this._roleLine.consumeFront() : null;
    if (!entry || !entry.node || !entry.view) {
      if (roleNode && roleNode.isValid) roleNode.destroy();
      if (onDone) onDone();
      return;
    }
    entry.view.addPassenger(roleNode, seatIndex, () => {
      if (onDone) onDone();
    });
  }

  playCarExit(carId: string, onDone?: () => void): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) {
      this._carViews.delete(carId);
      if (onDone) onDone();
      return;
    }
    entry.view.playExit(() => {
      const n = entry.node;
      this._carViews.delete(carId);
      this._nodeToCarId.delete(n);
      if (n && n.isValid) n.destroy();
      if (this.node && this.node.isValid && onDone) onDone();
    });
  }

  playGarageDispense(garageId: string, carId: string, remaining: number, onDone?: () => void): void {
    const gv = this._garageViews.get(garageId);
    if (gv) gv.setNumber(remaining);
    const entry = this._carViews.get(carId);
    if (!gv || !entry || !entry.node || !entry.node.isValid) {
      if (onDone) onDone();
      return;
    }
    entry.node.active = true;
    gv.playDispense(entry.node, () => {
      if (this.node && this.node.isValid && onDone) onDone();
    });
  }

  playHelicopter(carId: string, onDone?: () => void): void {
    const entry = this._carViews.get(carId);
    if (!entry || !entry.node || !entry.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const node = entry.node;
    const target = this._parkingsView.getAnchorWorldPos(7);
    const land = new Vec3(target.x, 0.1, target.z);
    const heli = this._helicopterRoot;
    if (heli) {
      heli.active = true;
      const home = heli.getWorldPosition();
      tween(heli)
        .to(0.2, { worldPosition: node.getWorldPosition() })
        .to(0.2, { worldPosition: new Vec3(land.x, land.y + 1, land.z) })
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
      .to(0.4, { worldPosition: land })
      .call(() => {
        this._animating = false;
        const slot7 = this._parkingsView.getSlotNode(7);
        if (slot7 && node && node.isValid) {
          node.setParent(slot7, true);
          node.setWorldPosition(target.x, target.y, target.z);
        }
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

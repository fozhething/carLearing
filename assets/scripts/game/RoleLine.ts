// 乘客队列：按 roleQueue 同步角色节点、从第一个门走 L 形折线到上车点排队、队首到达通知、消费队首
import { Node } from 'cc';
import { CarColor } from './GameTypes';
import { getQuality } from './PerfConfig';
import { RoleView } from './RoleView';

export interface RoleLineOptions {
  rolesRoot: Node | null;
  spawnRole: () => Node | null;
  onFrontReady?: () => void;
  /** 移动速度（单位/秒），默认 8 */
  speed?: number;
  /** 队列缩短/清空时回收节点（不传则直接销毁） */
  recycleRole?: (node: Node) => void;
}

// 队列布局（相对 Scene/Roles 本地坐标）：
// 前排 8 个沿 -x 排开（x=0 为上车点，最左端约 x=-9.8 靠近第一个门），
// 其余角色沿门口列（x=-10）向 -z 依次排到门内。
const FRONT_Z = 0.2;
const ROW_SLOT_COUNT = 8;
const ROW_GAP = 1.4;
const DOOR_X = -10;
const COLUMN_GAP = 0.8;
const BIRTH_Z_BASE = -6;
const BIRTH_Z_STEP = 2;
const EPS = 1e-4;
const ROW_ROT_Y = 90;
/** 乘客走位默认速度（单位/秒）；传 options.speed 可覆盖 */
export const ROLE_WALK_SPEED = 12;

export class RoleLine {
  private _root: Node | null = null;
  private _spawn: (() => Node | null) | null = null;
  private _onFrontReady: (() => void) | null = null;
  private _recycle: ((node: Node) => void) | null = null;
  private _nodes: Node[] = [];
  private _views: RoleView[] = [];
  private _frontReady = false;
  private _frontNotified = false;
  private _speed = ROLE_WALK_SPEED;

  constructor(options: RoleLineOptions) {
    this._root = options.rolesRoot;
    this._spawn = options.spawnRole;
    this._onFrontReady = options.onFrontReady || null;
    this._recycle = options.recycleRole || null;
    this._speed = options.speed && options.speed > 0 ? options.speed : ROLE_WALK_SPEED;
  }

  get count(): number {
    return this._nodes.length;
  }

  getNodes(): Node[] {
    return this._nodes.slice();
  }

  getFrontNode(): Node | null {
    return this._nodes.length ? this._nodes[0] : null;
  }

  isFrontReady(): boolean {
    return this._frontReady;
  }

  /** 第 index 个角色的排队目标位置：前 8 个横排在 z=0.2，其余在门口列向门内延伸 */
  static targetPosition(index: number): { x: number; z: number } {
    if (index < ROW_SLOT_COUNT) {
      const x = -index * ROW_GAP;
      return { x: x === 0 ? 0 : x, z: FRONT_Z };
    }
    const columnIndex = index - (ROW_SLOT_COUNT - 1);
    return { x: DOOR_X, z: FRONT_Z - columnIndex * COLUMN_GAP };
  }

  static targetX(index: number): number {
    return RoleLine.targetPosition(index).x;
  }

  static targetZ(index: number): number {
    return RoleLine.targetPosition(index).z;
  }

  /** 出生位置：第一个门内（本地 x=-10，z=-6 - index*2），沿 +z 走出门再沿 +x 入队 */
  static spawnPosition(index: number): { x: number; z: number } {
    return { x: DOOR_X, z: BIRTH_Z_BASE - index * BIRTH_Z_STEP };
  }

  private _release(node: Node): void {
    if (this._recycle) {
      if (node && node.isValid) node.removeFromParent();
      this._recycle(node);
    } else if (node && node.isValid) {
      node.destroy();
    }
  }

  /** 同步可见角色（最多 maxVisible 个）：颜色与队列一一对应；多余节点回收/销毁；不足补建 */
  sync(roleQueue: CarColor[], maxVisible: number = getQuality().maxVisibleRoles): void {
    const limit = maxVisible > 0 ? maxVisible : 0;
    const count = Math.min(roleQueue ? roleQueue.length : 0, limit);

    while (this._nodes.length > count) {
      const node = this._nodes.pop() as Node;
      this._views.pop();
      this._release(node);
    }

    for (let i = 0; i < count; i++) {
      const color = roleQueue[i];
      let node = this._nodes[i];
      let view = this._views[i];
      if (!node || !node.isValid) {
        node = this._spawn ? this._spawn() : null;
        if (!node) continue;
        if (this._root) this._root.addChild(node);
        const spawn = RoleLine.spawnPosition(i);
        node.setPosition(spawn.x, 0, spawn.z);
        node.setRotationFromEuler(0, 0, 0);
        node.setScale(1, 1, 1);
        view = node.getComponent(RoleView);
        if (!view) view = node.addComponent(RoleView);
        view.init(color);
        view.setActive(true);
        this._nodes[i] = node;
        this._views[i] = view;
      } else {
        if (view) {
          view.setColor(color);
          view.setActive(true);
        }
      }
    }

    if (count === 0) {
      this._frontReady = false;
      this._frontNotified = false;
    }
  }

  /**
   * 每帧更新走位：
   * 先沿 z 走到目标 z（从门内走出/门口列前移），到达后再沿 x 走到目标 x（前排横向排队）。
   * 队首到达 (0, 0, 0.2) 时触发 onFrontReady（每次到达只通知一次）。
   */
  update(dt: number): void {
    if (!this._nodes.length || !(dt > 0)) return;
    const step = this._speed * dt;
    for (let i = 0; i < this._nodes.length; i++) {
      const node = this._nodes[i];
      if (!node || !node.isValid) continue;
      const target = RoleLine.targetPosition(i);
      const pos = node.getPosition();
      let x = pos.x;
      let z = pos.z;
      let remaining = step;

      const dz = target.z - z;
      if (Math.abs(dz) > EPS) {
        const move = Math.min(Math.abs(dz), remaining);
        z += (dz > 0 ? 1 : -1) * move;
        remaining -= move;
      }
      if (remaining > 1e-9 && Math.abs(target.z - z) <= EPS) {
        const dx = target.x - x;
        if (Math.abs(dx) > EPS) {
          const move = Math.min(Math.abs(dx), remaining);
          x += (dx > 0 ? 1 : -1) * move;
        }
      }
      const moved = x !== pos.x || z !== pos.z;
      if (moved) {
        node.setPosition(x, pos.y, z);
      }

      // 进入前排（到达 z=0.2）后转向 +x 方向站立/行走，门口列面向 +z
      const rowPhase = i < ROW_SLOT_COUNT && z >= target.z - EPS;
      const rotY = rowPhase ? ROW_ROT_Y : 0;
      const euler = node.eulerAngles;
      if (Math.abs(euler.y - rotY) > 0.01) {
        node.setRotationFromEuler(0, rotY, 0);
      }

      // 行走/待机动画联动，避免角色“滑行”；到达目标的当帧即切回待机
      const view = this._views[i];
      if (view && view.node) {
        const arrived = Math.abs(x - target.x) <= EPS && Math.abs(z - target.z) <= EPS;
        if (moved && !arrived) view.playWalk();
        else view.playIdle();
      }
    }

    const front = this._nodes[0];
    if (front && front.isValid && !this._frontReady) {
      const t = RoleLine.targetPosition(0);
      const p = front.getPosition();
      if (Math.abs(p.x - t.x) <= EPS && Math.abs(p.z - t.z) <= EPS) {
        this._frontReady = true;
        if (!this._frontNotified) {
          this._frontNotified = true;
          if (this._onFrontReady) this._onFrontReady();
        }
      }
    }
  }

  /** 取出队首角色节点交给上车动画；后续角色成为新队首（需要重新走到上车点） */
  consumeFront(): Node | null {
    if (!this._nodes.length) return null;
    const node = this._nodes.shift() as Node;
    this._views.shift();
    this._frontReady = false;
    this._frontNotified = false;
    if (node && node.isValid) node.removeFromParent();
    return node;
  }

  clear(): void {
    for (let i = 0; i < this._nodes.length; i++) {
      const node = this._nodes[i];
      this._release(node);
    }
    this._nodes = [];
    this._views = [];
    this._frontReady = false;
    this._frontNotified = false;
  }
}

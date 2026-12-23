// 乘客队列：按 roleQueue 同步角色节点、走位到上车点、队首到达通知、消费队首
import { Node, Vec3 } from 'cc';
import { MAX_VISIBLE_ROLES } from './GameConstants';
import { CarColor } from './GameTypes';
import { RoleView } from './RoleView';

export interface RoleLineOptions {
  rolesRoot: Node | null;
  spawnRole: () => Node | null;
  onFrontReady?: () => void;
  /** 移动速度（单位/秒），默认 4 */
  speed?: number;
}

const FRONT_Z = 0.2;
const SLOT_GAP = 1.5;
const BIRTH_Z_BASE = -6;
const BIRTH_Z_STEP = 2;

export class RoleLine {
  private _root: Node | null = null;
  private _spawn: (() => Node | null) | null = null;
  private _onFrontReady: (() => void) | null = null;
  private _nodes: Node[] = [];
  private _views: RoleView[] = [];
  private _frontReady = false;
  private _frontNotified = false;
  private _speed = 4;

  constructor(options: RoleLineOptions) {
    this._root = options.rolesRoot;
    this._spawn = options.spawnRole;
    this._onFrontReady = options.onFrontReady || null;
    this._speed = options.speed && options.speed > 0 ? options.speed : 4;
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

  /** 第 index 个角色站位目标的本地 z */
  static targetZ(index: number): number {
    return FRONT_Z - index * SLOT_GAP;
  }

  /** 同步可见角色（最多 maxVisible 个）：颜色与队列一一对应；多余节点销毁；不足补建 */
  sync(roleQueue: CarColor[], maxVisible: number = MAX_VISIBLE_ROLES): void {
    const limit = maxVisible > 0 ? maxVisible : 0;
    const count = Math.min(roleQueue ? roleQueue.length : 0, limit);

    while (this._nodes.length > count) {
      const node = this._nodes.pop() as Node;
      this._views.pop();
      if (node && node.isValid) node.destroy();
    }

    for (let i = 0; i < count; i++) {
      const color = roleQueue[i];
      let node = this._nodes[i];
      let view = this._views[i];
      if (!node || !node.isValid) {
        node = this._spawn ? this._spawn() : null;
        if (!node) continue;
        if (this._root) this._root.addChild(node);
        node.setPosition(0, 0, BIRTH_Z_BASE - i * BIRTH_Z_STEP);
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

  /** 每帧更新走位；队首到达 (0,0,0.2) 时触发 onFrontReady（每次到达只通知一次） */
  update(dt: number): void {
    if (!this._nodes.length || !(dt > 0)) return;
    const step = this._speed * dt;
    for (let i = 0; i < this._nodes.length; i++) {
      const node = this._nodes[i];
      if (!node || !node.isValid) continue;
      const targetZ = RoleLine.targetZ(i);
      const pos = node.getPosition();
      if (pos.z !== targetZ) {
        let z = pos.z;
        if (z < targetZ) z = Math.min(targetZ, z + step);
        else z = Math.max(targetZ, z - step);
        node.setPosition(pos.x, pos.y, z);
      }
    }
    const front = this._nodes[0];
    if (front && front.isValid && !this._frontReady) {
      const z = front.getPosition().z;
      if (z >= FRONT_Z - 1e-4) {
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
      if (node && node.isValid) node.destroy();
    }
    this._nodes = [];
    this._views = [];
    this._frontReady = false;
    this._frontNotified = false;
  }
}

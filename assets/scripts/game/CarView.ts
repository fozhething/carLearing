// 车辆表现组件：颜色网格切换、场上/停车视觉、抖动、按路点移动、离场、乘客入座
import { _decorator, Component, MeshRenderer, Node, tween, Vec3 } from 'cc';
import { CarColor } from './GameTypes';
import { carForward, planExitRoute } from './GameRules';
import { LEVEL_ORIGIN } from './GameConstants';
import { CarState } from './GameModel';
import { RoleView } from './RoleView';

const { ccclass } = _decorator;

export const MOVE_SPEED = 22; // 世界单位/秒（可调）
export const MOVE_MIN_DURATION = 0.12;
export const MOVE_MAX_DURATION = 0.4;
export const EXIT_SPEED = 24;
export const EXIT_MIN_DURATION = 0.24;
export const EXIT_MAX_DURATION = 0.55;
const SIT_DURATION = 0.14;
/** 每段起步时快速转到行进方向的时长（不拖到整段末尾才转完） */
export const TURN_DURATION = 0.07;
/** 最后一段末尾快速转到落位朝向的时长（到达终点时已经转好，不在停稳后滞留原地转） */
export const FINAL_TURN_DURATION = 0.08;

export type CarMovePoint = Vec3 & { rotY?: number };
export interface CarMoveOptions {
  finalRotY?: number;
}

/** 按距离计算动画时长并 clamp 到 [min,max]（避免长距离段用固定短时长显得瞬移） */
export function durationFor(distance: number, speed: number, min: number, max: number): number {
  if (!(distance > 0)) return min;
  if (!(speed > 0)) return max;
  return Math.min(max, Math.max(min, distance / speed));
}

/** 把目标角度归一到离当前角度最近的等价角，避免 tween 绕远路旋转 */
function nearestAngle(from: number, to: number): number {
  const diff = ((((to - from) % 360) + 540) % 360) - 180;
  return from + diff;
}

@ccclass('CarView')
export class CarView extends Component {
  private _carId = '';
  private _color: CarColor | null = null;
  private _parked = false;

  get carId(): string {
    return this._carId;
  }

  get color(): CarColor | null {
    return this._color;
  }

  get isParkedVisual(): boolean {
    return this._parked;
  }

  init(car: CarState): void {
    this._carId = car.id;
    this._parked = false;
    CarView.hideSeatRenderers(this.node);
    this.setColor(car.color);
    this.setBoardVisual();
  }

  /**
   * 禁用座椅锚点（Cube/Cube-001...）的 MeshRenderer 渲染，减少 DrawCall；
   * 只关 enabled，保留节点 active 与结构，乘客仍可挂到座位锚点下。
   */
  static hideSeatRenderers(carNode: Node | null): void {
    const seets = carNode ? carNode.getChildByName('Seets') : null;
    if (!seets) return;
    for (let i = 0; i < seets.children.length; i++) {
      const seat = seets.children[i];
      const mr = seat ? seat.getComponent(MeshRenderer) : null;
      if (mr) mr.enabled = false;
    }
  }

  /** 座位数量（读取 Seets 子节点数，应与 CAR_SPECS 一致） */
  getCapacity(): number {
    const seets = this.node ? this.node.getChildByName('Seets') : null;
    return seets ? seets.children.length : 0;
  }

  getSeatNode(index: number): Node | null {
    const seets = this.node ? this.node.getChildByName('Seets') : null;
    if (!seets) return null;
    return seets.children[index] || null;
  }

  /** 仅激活与 color 同名的颜色网格；所有颜色节点的 top 子节点保持 active；停车状态下隐藏当前 top */
  setColor(color: CarColor): void {
    this._color = color;
    const meshs = this.node ? this.node.getChildByName('Meshs') : null;
    if (!meshs) return;
    for (let i = 0; i < meshs.children.length; i++) {
      const group = meshs.children[i];
      const top = group.children.length > 0 ? group.children[0] : null;
      if (top) top.active = true;
      group.active = group.name === color;
    }
    if (this._parked) {
      const cur = meshs.getChildByName(color);
      const curTop = cur && cur.children.length > 0 ? cur.children[0] : null;
      if (curTop) curTop.active = false;
    }
  }

  /** 场上可点击状态：箭头显示、当前颜色 top 显示、缩放 1 */
  setBoardVisual(): void {
    this._parked = false;
    const arrow = this.node ? this.node.getChildByName('arrow') : null;
    if (arrow) arrow.active = true;
    const meshs = this.node ? this.node.getChildByName('Meshs') : null;
    const cur = meshs && this._color ? meshs.getChildByName(this._color) : null;
    const top = cur && cur.children.length > 0 ? cur.children[0] : null;
    if (top) top.active = true;
    if (this.node) this.node.setScale(1, 1, 1);
  }

  /** 停车状态：箭头隐藏、当前颜色 top 隐藏、缩放 1.15 */
  setParkedVisual(): void {
    this._parked = true;
    const arrow = this.node ? this.node.getChildByName('arrow') : null;
    if (arrow) arrow.active = false;
    const meshs = this.node ? this.node.getChildByName('Meshs') : null;
    const cur = meshs && this._color ? meshs.getChildByName(this._color) : null;
    const top = cur && cur.children.length > 0 ? cur.children[0] : null;
    if (top) top.active = false;
    if (this.node) this.node.setScale(1.15, 1.15, 1.15);
  }

  /** 被挡住：沿车头方向前冲 max(0.15, pushDistance) 再回原位（0.1s + 0.1s） */
  playBlocked(pushDistance: number): void {
    if (!this.node || !this.node.isValid) return;
    const dist = Math.max(0.15, pushDistance || 0);
    const start = this.node.getPosition();
    const rotY = this.node.eulerAngles.y;
    const fwd = carForward(rotY);
    const target = new Vec3(start.x + fwd.x * dist, start.y, start.z + fwd.z * dist);
    tween(this.node)
      .to(0.1, { position: target }, { easing: 'quadOut' })
      .to(0.1, { position: start }, { easing: 'quadIn' })
      .start();
  }

  /**
   * 按路点依次移动到目标（世界坐标，路点可带 rotY 指定该段目标朝向），每段按距离计算时长。
   * 转向节奏：
   * - 每段起步后 TURN_DURATION（约 0.09s）内快速转到该段行进方向并保持，避免车快到/到了还在慢慢转；
   * - 最后一段若传 finalRotY（落位朝向），在到达前的 FINAL_TURN_DURATION（约 0.1s）内提前转到落位朝向，
   *   到达终点时姿态已就位，不再停稳后原地滞留旋转。
   */
  playMove(
    points: CarMovePoint[],
    onDone?: () => void,
    optionsOrFinalRotY?: number | CarMoveOptions
  ): void {
    if (!this.node || !this.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const pts = points || [];
    if (pts.length === 0) {
      if (onDone) onDone();
      return;
    }
    const finalRotY =
      typeof optionsOrFinalRotY === 'number'
        ? optionsOrFinalRotY
        : optionsOrFinalRotY && typeof optionsOrFinalRotY.finalRotY === 'number'
          ? optionsOrFinalRotY.finalRotY
          : undefined;
    const node = this.node;
    let curRot = node.eulerAngles.y;
    const wp = node.getWorldPosition();
    let prev = new Vec3(wp.x, wp.y, wp.z);
    let tw: any = tween(node);
    let lastTargetRot = curRot;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const dz = p.z - prev.z;
      const dist = Math.hypot(dx, dy, dz);
      const dur = durationFor(dist, MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION);
      const startRot = curRot;
      let moveRot = startRot;
      if (typeof p.rotY === 'number' && isFinite(p.rotY)) {
        moveRot = nearestAngle(startRot, p.rotY);
      } else if (dx * dx + dz * dz > 1e-8) {
        const heading = (Math.atan2(dx, dz) * 180) / Math.PI;
        moveRot = nearestAngle(startRot, heading);
      }
      const moveDelta = moveRot - startRot;
      const isLast = i === pts.length - 1;
      const useFinal = isLast && typeof finalRotY === 'number' && isFinite(finalRotY);
      let endRot = moveRot;
      let finalDelta = 0;
      let finalStartRatio = 1;
      if (useFinal) {
        endRot = nearestAngle(moveRot, finalRotY as number);
        finalDelta = endRot - moveRot;
        // 最后段：在到达前约 FINAL_TURN_DURATION 时间内完成落位转向
        finalStartRatio = 1 - FINAL_TURN_DURATION / Math.max(dur, 1e-3);
        if (finalStartRatio < 0) finalStartRatio = 0;
      }
      // 每段起步快速转向：TURN_DURATION（不超过整段时长）；若与末尾落位转向重叠，则收紧起步转向区间
      let turnRatio = Math.min(1, TURN_DURATION / Math.max(dur, 1e-3));
      if (useFinal) turnRatio = Math.min(turnRatio, Math.max(0.05, finalStartRatio));
      const opts = {
        easing: 'sineInOut',
        onUpdate: (targetObj: any, ratio?: number) => {
          const r = typeof ratio === 'number' ? Math.max(0, Math.min(1, ratio)) : 1;
          if (useFinal && r >= finalStartRatio) {
            const p2 = Math.min(1, (r - finalStartRatio) / Math.max(1e-6, 1 - finalStartRatio));
            const e2 = 1 - (1 - p2) * (1 - p2);
            node.setRotationFromEuler(0, moveRot + finalDelta * e2, 0);
            return;
          }
          const p1 = Math.min(1, r / Math.max(turnRatio, 1e-6));
          const e1 = 1 - (1 - p1) * (1 - p1);
          node.setRotationFromEuler(0, startRot + moveDelta * e1, 0);
          void targetObj;
        },
      };
      // 只 tween 位置，旋转统一由 onUpdate 控制，避免旋转拖到整段末尾且不受属性更新顺序影响
      tw = tw.to(dur, { worldPosition: new Vec3(p.x, p.y, p.z) }, opts);
      curRot = endRot;
      lastTargetRot = endRot;
      prev = new Vec3(p.x, p.y, p.z);
    }
    tw.call(() => {
      if (node && node.isValid) node.setRotationFromEuler(0, lastTargetRot, 0);
      if (onDone) onDone();
    }).start();
  }

  /**
   * 满车离场：车位 → 正前方马路 → 沿马路从较近一侧开出画面（±12.5）。
   * exitPoints 可由 BoardView 用 planExitRoute 预先算好传世界坐标；不传时按当前节点位置自行计算。
   */
  playExit(onDone?: () => void, exitPoints?: CarMovePoint[]): void {
    if (!this.node || !this.node.isValid) {
      if (onDone) onDone();
      return;
    }
    let pts = exitPoints;
    if (!pts || pts.length === 0) {
      const wp = this.node.getWorldPosition();
      const localSlot = { x: wp.x - LEVEL_ORIGIN.x, z: wp.z - LEVEL_ORIGIN.z };
      const localRoute = planExitRoute(localSlot);
      pts = localRoute.map((p) => {
        const v = new Vec3(p.x + LEVEL_ORIGIN.x, wp.y, p.z + LEVEL_ORIGIN.z) as CarMovePoint;
        if (typeof p.rotY === 'number') v.rotY = p.rotY;
        return v;
      });
    }
    this.playMove(pts, onDone);
  }

  /** 乘客入座：挂到 Seets 对应座位，播放坐下动画与归位缓动 */
  addPassenger(roleNode: Node | null, seatIndex: number, onDone?: () => void): void {
    const seat = this.getSeatNode(seatIndex);
    if (!roleNode || !roleNode.isValid || !seat) {
      if (onDone) onDone();
      return;
    }
    roleNode.setParent(seat, true);
    const view = roleNode.getComponent(RoleView);
    if (view) {
      view.setSit();
      view.playSit();
    }
    tween(roleNode)
      .to(
        SIT_DURATION,
        {
          position: new Vec3(0, 0, -0.1),
          scale: new Vec3(0.9, 0.9, 0.9),
        },
        { easing: 'quadOut' }
      )
      .call(() => {
        if (onDone) onDone();
      })
      .start();
  }
}

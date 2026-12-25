// 车辆表现组件：颜色网格切换、场上/停车视觉、抖动、按路点移动、离场、乘客入座
import { _decorator, Component, find, MeshRenderer, Node, tween, Vec3 } from 'cc';
import { CarColor } from './GameTypes';
import { carForward } from './GameRules';
import { CarState } from './GameModel';
import { RoleView } from './RoleView';

const { ccclass } = _decorator;

const MOVE_SPEED = 18; // 世界单位/秒
const MOVE_MIN_DURATION = 0.16;
const MOVE_MAX_DURATION = 0.5;
const EXIT_SPEED = 18;
const EXIT_MIN_DURATION = 0.35;
const EXIT_MAX_DURATION = 0.8;
const SIT_DURATION = 0.2;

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
   * 按路点依次移动到目标（世界坐标），每段按距离计算时长、平滑缓动并转向路点方向；
   * finalRotY 可选（最后一站车位传 PARKING_ROT_Y），让最后一段提前转到落位朝向，避免入位瞬间急转。
   */
  playMove(points: Vec3[], onDone?: () => void, finalRotY?: number): void {
    if (!this.node || !this.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const pts = points || [];
    if (pts.length === 0) {
      if (onDone) onDone();
      return;
    }
    const node = this.node;
    let curRot = node.eulerAngles.y;
    const wp = node.getWorldPosition();
    let prev = new Vec3(wp.x, wp.y, wp.z);
    let tw: any = tween(node);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const dz = p.z - prev.z;
      const dist = Math.hypot(dx, dy, dz);
      const baseRot = curRot;
      let rotY = curRot;
      if (dx * dx + dz * dz > 1e-8) {
        const heading = (Math.atan2(dx, dz) * 180) / Math.PI;
        rotY = nearestAngle(baseRot, heading);
      }
      const isLast = i === pts.length - 1;
      if (isLast && typeof finalRotY === 'number' && isFinite(finalRotY)) {
        rotY = nearestAngle(baseRot, finalRotY);
      }
      curRot = rotY;
      const dur = durationFor(dist, MOVE_SPEED, MOVE_MIN_DURATION, MOVE_MAX_DURATION);
      tw = tw.to(
        dur,
        { worldPosition: new Vec3(p.x, p.y, p.z), eulerAngles: new Vec3(0, rotY, 0) },
        { easing: 'sineInOut' }
      );
      prev = new Vec3(p.x, p.y, p.z);
    }
    tw.call(() => {
      if (onDone) onDone();
    }).start();
  }

  /** 离场：转向道路右侧终点并加速驶离（时长按距离计算），结束后回调 onDone */
  playExit(onDone?: () => void): void {
    if (!this.node || !this.node.isValid) {
      if (onDone) onDone();
      return;
    }
    const pointNode = find('Scene/grounds/physicRoodTop/rightPoint') || find('Scene/grounds/physicRoodBottom/rightPoint');
    const target = pointNode ? pointNode.getWorldPosition() : new Vec3(12, 0, 3.02);
    const node = this.node;
    const wp = node.getWorldPosition();
    const dx = target.x - wp.x;
    const dy = target.y - wp.y;
    const dz = target.z - wp.z;
    const dist = Math.hypot(dx, dy, dz);
    const rotY =
      dx * dx + dz * dz > 1e-8
        ? nearestAngle(node.eulerAngles.y, (Math.atan2(dx, dz) * 180) / Math.PI)
        : node.eulerAngles.y;
    const dur = durationFor(dist, EXIT_SPEED, EXIT_MIN_DURATION, EXIT_MAX_DURATION);
    tween(node)
      .to(
        dur,
        { worldPosition: new Vec3(target.x, target.y, target.z), eulerAngles: new Vec3(0, rotY, 0) },
        { easing: 'quadIn' }
      )
      .call(() => {
        if (onDone) onDone();
      })
      .start();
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

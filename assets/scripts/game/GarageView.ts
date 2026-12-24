// 车库表现组件：占位车重建、数量 Label3D、出车动画
import { _decorator, Component, Node, tween, Vec3 } from 'cc';
import { GarageCarConfig } from './GameTypes';
import { garageForward, normalizeDeg } from './GameRules';
import { GarageState } from './GameModel';
import { Label3D } from './Label3D';

const { ccclass } = _decorator;

const DISPENSE_DURATION = 0.5;

@ccclass('GarageView')
export class GarageView extends Component {
  private _garageId = '';
  private _numberLabel: Label3D | null = null;
  private _number = 0;

  get garageId(): string {
    return this._garageId;
  }

  get number(): number {
    return this._number;
  }

  init(state: GarageState, spawnCar: (cfg: GarageCarConfig) => Node | null): void {
    this._garageId = state.id;
    const cars = this.node.getChildByName('cars');
    if (cars) {
      cars.destroyAllChildren();
      for (let i = 0; i < state.queue.length; i++) {
        const cfg = state.queue[i];
        const carNode = spawnCar ? spawnCar(cfg) : null;
        if (carNode) {
          carNode.setPosition(0, 0, 0);
          cars.addChild(carNode);
          // 车库内未出库车辆不参与渲染，出车时由 BoardView/playDispense 激活
          carNode.active = false;
        }
      }
    }
    const numNode = this.node.getChildByPath('tips/num');
    if (numNode) {
      let label = numNode.getComponent(Label3D);
      if (!label) label = numNode.addComponent(Label3D);
      this._numberLabel = label;
      this.setNumber(state.total);
    }
  }

  setNumber(n: number): void {
    this._number = n;
    if (this._numberLabel) this._numberLabel.string = String(n);
  }

  getNumberText(): string {
    return this._numberLabel ? this._numberLabel.string : '';
  }

  /**
   * 出车动画：车从车库内脱离到父节点（保持世界坐标）→ 飞向「车库世界坐标 + forward * 7」，
   * 车体转向 rotY + 180，结束后回调 onDone。
   */
  playDispense(carNode: Node | null, onDone?: () => void): void {
    if (!carNode || !carNode.isValid) {
      if (onDone) onDone();
      return;
    }
    const parent = this.node.parent;
    if (parent && carNode.parent !== parent) carNode.setParent(parent, true);
    carNode.active = true;
    const rotY = this.node.eulerAngles.y;
    carNode.setRotationFromEuler(0, normalizeDeg(rotY + 180), 0);
    const gp = this.node.getWorldPosition();
    const dir = garageForward(rotY);
    const target = new Vec3(gp.x + dir.x * 7, 0.1, gp.z + dir.z * 7);
    tween(carNode)
      .to(DISPENSE_DURATION, { worldPosition: target }, { easing: 'quadOut' })
      .call(() => {
        if (onDone) onDone();
      })
      .start();
  }
}

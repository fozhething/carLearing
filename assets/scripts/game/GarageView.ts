// 车库表现组件：占位车重建、数量 Label3D、出车动画
import { _decorator, Component, Node, tween, Vec3 } from 'cc';
import { GarageCarConfig } from './GameTypes';
import { garageForward, normalizeDeg } from './GameRules';
import { GarageState } from './GameModel';
import { Label3D } from './Label3D';

const { ccclass } = _decorator;

// 出车动画参数（局部坐标，单位与世界一致；可在预览中微调起点/门口偏移）
export const DISPENSE_START_OFFSET = -0.45; // 起点在车库内（负方向，被车库模型遮住）
export const DISPENSE_MOUTH_OFFSET = 0.9; // 车身探出车库口的位置
export const DISPENSE_TARGET_OFFSET = 7; // 与 GameModel.tick 的出车距离一致
export const DISPENSE_EMERGE_DURATION = 0.18; // 出库段：由慢到快
export const DISPENSE_DRIVE_DURATION = 0.42; // 驶出段：由快到慢停稳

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
   * 出车动画：车挂到父节点（Levels 局部坐标）→ 从车库内部/门口分段驶向
   * 「车库局部坐标 + forward * 7」；车体转向 rotY + 180，结束后回调 onDone。
   * 起点先藏在车库模型内（active 最后才打开），避免“先在车库中心闪现再飞出去”。
   */
  playDispense(carNode: Node | null, onDone?: () => void): void {
    if (!carNode || !carNode.isValid) {
      if (onDone) onDone();
      return;
    }
    const parent = this.node.parent;
    if (parent && carNode.parent !== parent) carNode.setParent(parent, false);
    const gp = this.node.position;
    const rotY = this.node.eulerAngles.y;
    const dir = garageForward(rotY);
    const start = new Vec3(
      gp.x + dir.x * DISPENSE_START_OFFSET,
      gp.y,
      gp.z + dir.z * DISPENSE_START_OFFSET
    );
    const mouth = new Vec3(gp.x + dir.x * DISPENSE_MOUTH_OFFSET, gp.y, gp.z + dir.z * DISPENSE_MOUTH_OFFSET);
    const target = new Vec3(
      gp.x + dir.x * DISPENSE_TARGET_OFFSET,
      gp.y,
      gp.z + dir.z * DISPENSE_TARGET_OFFSET
    );
    carNode.setPosition(start);
    carNode.setRotationFromEuler(0, normalizeDeg(rotY + 180), 0);
    carNode.active = true;
    tween(carNode)
      .to(DISPENSE_EMERGE_DURATION, { position: mouth }, { easing: 'quadIn' })
      .to(DISPENSE_DRIVE_DURATION, { position: target }, { easing: 'quadOut' })
      .call(() => {
        if (onDone) onDone();
      })
      .start();
  }
}

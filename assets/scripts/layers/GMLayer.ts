// GM 调试层：?gm=1 时由 Root 动态打开（无 prefab，代码创建简单节点 UI）
import { _decorator, Button, Label, Node, UITransform } from 'cc';
import { EventManager } from '../core/EventManager';
import { UserData } from '../core/UserData';
import { MAX_LEVEL } from '../game/GameConstants';
import { BaseComp } from '../ui/BaseComp';
import { LayerManager } from '../ui/LayerManager';
import { LayerType, UIID } from '../ui/GameUIConfig';
import { GamePage } from './GamePage';

const { ccclass } = _decorator;

@ccclass('GMLayer')
export class GMLayer extends BaseComp {
  static current: GMLayer | null = null;

  private _built = false;

  static open(host?: Node | null): GMLayer | null {
    if (GMLayer.current && GMLayer.current.isValid && GMLayer.current.node) return GMLayer.current;
    let layer: Node | null = host || null;
    if (!layer) layer = LayerManager.getLayer(LayerType.Dialog);
    if (!layer) layer = LayerManager.getLayer(LayerType.Notify);
    if (!layer) layer = LayerManager.getLayer(LayerType.UI);
    if (!layer) return null;
    const node = new Node('GMLayer');
    if (!node.getComponent(UITransform)) node.addComponent(UITransform);
    layer.addChild(node);
    const comp = node.addComponent(GMLayer);
    GMLayer.current = comp;
    comp.buildUi();
    return comp;
  }

  static close(): void {
    const cur = GMLayer.current;
    GMLayer.current = null;
    if (cur && cur.node && cur.node.isValid) cur.node.destroy();
  }

  static resetForTest(): void {
    GMLayer.current = null;
  }

  onLoad(): void {
    this.buildUi();
  }

  onDestroy(): void {
    if (GMLayer.current === this) GMLayer.current = null;
    EventManager.targetOff(this);
  }

  buildUi(): void {
    if (this._built || !this.node) return;
    this._built = true;
    this._createButton('btn_prev_level', '上一关', 320);
    this._createButton('btn_next_level', '下一关', 250);
    this._createButton('btn_win', '直接通关', 180);
    this._createButton('btn_dispense', '立即出车', 110);
    this._createButton('btn_unlock', '解锁车位', 40);
    this._createButton('btn_close', '关闭', -30);
    this.bindClick('btn_prev_level', this.onPrevLevel);
    this.bindClick('btn_next_level', this.onNextLevel);
    this.bindClick('btn_win', this.onWinClick);
    this.bindClick('btn_dispense', this.onDispenseClick);
    this.bindClick('btn_unlock', this.onUnlockClick);
    this.bindClick('btn_close', this.onCloseClick);
  }

  private _createButton(name: string, text: string, y: number): Node | null {
    if (!this.node) return null;
    const btn = new Node(name);
    btn.addComponent(UITransform);
    btn.addComponent(Button);
    btn.setPosition(0, y, 0);
    const labelNode = new Node('Label');
    labelNode.addComponent(UITransform);
    const label = labelNode.addComponent(Label);
    label.string = text;
    btn.addChild(labelNode);
    this.node.addChild(btn);
    return btn;
  }

  private onPrevLevel(): void {
    this._stepLevel(-1);
  }

  private onNextLevel(): void {
    this._stepLevel(1);
  }

  private onWinClick(): void {
    this.winLevel();
  }

  private onDispenseClick(): void {
    this.finishDispenseNow();
  }

  private onUnlockClick(): void {
    this.unlockAllParkings();
  }

  private onCloseClick(): void {
    this.close();
  }

  private _stepLevel(delta: number): void {
    const gp = GamePage.current;
    const base = gp && gp.isValid ? gp.getLevelId() : UserData.data.level;
    void this.jumpToLevel(base + delta);
  }

  private static _clampLevel(level: number): number {
    let n = Math.floor(Number(level));
    if (!isFinite(n) || n < 1) n = 1;
    if (n > MAX_LEVEL) n = MAX_LEVEL;
    return n;
  }

  /** 跳到指定关（钳制 1..100）；无 GamePage 时从首页打开 GamePage */
  async jumpToLevel(levelId: number): Promise<boolean> {
    const target = GMLayer._clampLevel(levelId);
    const gp = GamePage.current;
    if (gp && gp.isValid) return gp.enterLevel(target);
    const comp = await LayerManager.open(UIID.GamePage, { level: target });
    if (comp) {
      LayerManager.close(UIID.HomePage);
      return true;
    }
    return false;
  }

  /** 直接通关：forceComplete 只改状态，settleWin 走唯一结算入口 */
  winLevel(): boolean {
    const gp = GamePage.current;
    if (!gp || !gp.isValid) return false;
    const model = gp.getModel();
    if (!model || model.status !== 'playing' || model.isSettled) return false;
    model.forceComplete();
    return !!model.settleWin();
  }

  /** 让正在出车的车辆立即完成出车动画（调用 finishDispense） */
  finishDispenseNow(): number {
    const gp = GamePage.current;
    if (!gp || !gp.isValid) return 0;
    const model = gp.getModel();
    if (!model) return 0;
    const ids: string[] = [];
    for (let i = 0; i < model.cars.length; i++) {
      const c = model.cars[i];
      if (c && c.state === 'dispensing') ids.push(c.id);
    }
    let count = 0;
    for (let i = 0; i < ids.length; i++) {
      if (model.finishDispense(ids[i])) count++;
    }
    return count;
  }

  /** 解锁 4（分享）/ 5（广告）/ 6（广告）车位 */
  unlockAllParkings(): number {
    const gp = GamePage.current;
    if (!gp || !gp.isValid) return 0;
    const model = gp.getModel();
    if (!model) return 0;
    let count = 0;
    if (model.unlockParking(4, 'share')) count++;
    if (model.unlockParking(5, 'ad')) count++;
    if (model.unlockParking(6, 'ad')) count++;
    return count;
  }

  close(): void {
    if (GMLayer.current === this) GMLayer.current = null;
    if (this.node && this.node.isValid) this.node.destroy();
  }
}

// 车位视觉：8 个 slot 节点的状态（locked / empty / inuse）、锁图标、车位锚点、停车挂载
import { Node, Vec3 } from 'cc';
import { PARKING_GROUND_Y, PARKING_ROT_Y } from './GameConstants';
import { ParkingSlotState } from './GameTypes';

export class ParkingsView {
  private _root: Node | null = null;
  private _slots: Node[] = [];

  bind(parkingsRoot: Node | null): void {
    this._root = parkingsRoot || null;
    this._slots = [];
    if (!parkingsRoot) return;
    const children = parkingsRoot.children;
    for (let i = 0; i < children.length && i < 8; i++) this._slots.push(children[i]);
  }

  getSlotNode(index: number): Node | null {
    return this._slots[index] || null;
  }

  /** 重置全部车位：清除旧车节点；0..3 为空位，4..7 为锁定 */
  resetAll(): void {
    for (let i = 0; i < this._slots.length; i++) {
      const slot = this._slots[i];
      if (!slot || !slot.isValid) continue;
      // 移除 children[1..] 旧车节点
      for (let c = slot.children.length - 1; c >= 1; c--) {
        const child = slot.children[c];
        if (child && child.isValid) child.destroy();
      }
      this.setState(i, i < 4 ? 'empty' : 'locked');
    }
  }

  setState(index: number, state: ParkingSlotState): void {
    const slot = this._slots[index];
    if (!slot || !slot.isValid) return;
    slot.name = state === 'locked' ? 'lock' : state;
    const sprite = slot.children.length > 0 ? slot.children[0] : null;
    if (!sprite) return;
    const locked = state === 'locked';
    for (let i = 0; i < sprite.children.length; i++) {
      const child = sprite.children[i];
      if (!child) continue;
      if (child.name === 'park-001') child.active = !locked;
      else child.active = locked; // park-002 / park-003 / park-004 锁图标与碰撞体
    }
  }

  /** 车位视觉锚点（slot.children[0] 的世界坐标） */
  getAnchorWorldPos(index: number): Vec3 {
    const slot = this._slots[index];
    if (!slot || !slot.isValid) return new Vec3(0, 0, 0);
    const sprite = slot.children.length > 0 ? slot.children[0] : null;
    if (!sprite) return slot.getWorldPosition();
    return sprite.getWorldPosition();
  }

  addCarNode(index: number, carNode: Node | null): void {
    const slot = this._slots[index];
    if (!slot || !slot.isValid || !carNode || !carNode.isValid) return;
    carNode.setParent(slot, true);
    const anchor = this.getAnchorWorldPos(index);
    carNode.setWorldPosition(anchor.x, PARKING_GROUND_Y, anchor.z);
    carNode.setRotationFromEuler(0, PARKING_ROT_Y, 0);
  }

  removeCarNode(index: number, carNode: Node | null): void {
    const slot = this._slots[index];
    if (!slot || !slot.isValid || !carNode || !carNode.isValid) return;
    if (carNode.parent === slot && carNode.isValid) carNode.destroy();
  }
}

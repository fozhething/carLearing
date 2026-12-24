// 车顶箭头 UI 覆盖层：原本每车 1 个 3D SpriteRenderer（57 个箭头 = 57 个 DrawCall），
// 改为挂在 UI 根下、LayerUI 之前的 UI Sprite 层：同一张 arrow 贴图由 UI 渲染合批（约 1 个 DrawCall）。
// 每帧把车顶 arrow 节点的世界位姿投影到 UI 本地坐标（位置/大小/朝向），停车或隐藏时自动隐藏。
import { Camera, Node, Sprite, UITransform, Vec3 } from 'cc';

export interface ArrowEntry {
  node: Node;
}

// arrow.png 为 49×64 像素（SpriteFrame 默认 100 像素/单位），arrow 节点缩放 (1.6, 2, 2)
const ARROW_HALF_W = (49 / 100) * 1.6 * 0.5; // 0.392
const ARROW_HALF_H = (64 / 100) * 2 * 0.5; // 0.64

/** 用四元数旋转向量（纯函数，便于单测） */
export function rotateByQuat(
  q: { x: number; y: number; z: number; w: number } | null | undefined,
  x: number,
  y: number,
  z: number
): [number, number, number] {
  if (!q) return [x, y, z];
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  const qx = q.x / len;
  const qy = q.y / len;
  const qz = q.z / len;
  const qw = q.w / len;
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

export class CarArrowOverlay {
  private _root: Node | null = null;
  private _layer = 0;
  private _sprites: Node[] = [];
  private _tmpCenter = new Vec3();
  private _tmpRight = new Vec3();
  private _tmpUp = new Vec3();
  private _tmpOutC = new Vec3();
  private _tmpOutR = new Vec3();
  private _tmpOutU = new Vec3();

  get layerRoot(): Node | null {
    return this._root;
  }

  /** 确保 UI 箭头层存在（UI 根下、LayerUI 之前：盖在 3D 之上、页面弹窗之下） */
  private _ensureRoot(uiRoot: Node | null): boolean {
    if (!uiRoot) return false;
    if (this._root && this._root.isValid && this._root.parent === uiRoot) return true;
    if (this._root && this._root.isValid && this._root.parent !== uiRoot) {
      // UI 根被替换（例如测试隔离/重建）：清掉旧引用
      this._sprites = [];
      this._root = null;
    }
    let root = uiRoot.getChildByName('CarArrowLayer');
    if (!root) {
      root = new Node('CarArrowLayer');
      root.layer = uiRoot.layer;
      const tf = root.addComponent(UITransform);
      const uiTf = uiRoot.getComponent(UITransform);
      if (uiTf && uiTf.contentSize) tf.setContentSize(uiTf.contentSize.width, uiTf.contentSize.height);
      uiRoot.addChild(root);
      const layerUI = uiRoot.getChildByName('LayerUI');
      if (layerUI) root.setSiblingIndex(layerUI.getSiblingIndex());
    }
    this._root = root;
    this._layer = uiRoot.layer;
    return true;
  }

  private _acquire(index: number, spriteFrame: any): Node {
    let node = this._sprites[index];
    if (!node || !node.isValid) {
      node = new Node('arrow_ui');
      node.layer = this._layer;
      node.addComponent(UITransform);
      const sp = node.addComponent(Sprite);
      const SpriteAny: any = Sprite;
      if (SpriteAny.SizeMode && SpriteAny.SizeMode.CUSTOM !== undefined) sp.sizeMode = SpriteAny.SizeMode.CUSTOM;
      if (SpriteAny.Type && SpriteAny.Type.SIMPLE !== undefined) sp.type = SpriteAny.Type.SIMPLE;
      node.active = false;
      (this._root as Node).addChild(node);
      this._sprites[index] = node;
    }
    const sp = node.getComponent(Sprite);
    if (sp && sp.spriteFrame !== spriteFrame) sp.spriteFrame = spriteFrame;
    return node;
  }

  private _hideFrom(start: number): void {
    for (let i = start; i < this._sprites.length; i++) {
      const n = this._sprites[i];
      if (n && n.isValid && n.active) n.active = false;
    }
  }

  hideAll(): void {
    this._hideFrom(0);
  }

  /**
   * 每帧同步：遍历车辆条目，找到车身上的 arrow 节点，按世界位姿投影到 UI 箭头层。
   * 箭头节点 activeInHierarchy=false（停车/车库内/隐藏）时对应 UI 箭头自动隐藏。
   */
  sync(entries: Iterable<ArrowEntry>, camera: Camera | null, uiRoot: Node | null, spriteFrame: any): void {
    const cam: any = camera;
    if (
      !spriteFrame ||
      !cam ||
      typeof cam.convertToUINode !== 'function' ||
      !this._ensureRoot(uiRoot)
    ) {
      this.hideAll();
      return;
    }
    const root = this._root as Node;
    let used = 0;
    for (const entry of entries) {
      const carNode = entry && entry.node;
      if (!carNode || !carNode.isValid) continue;
      const arrow = carNode.getChildByName('arrow');
      if (!arrow || !arrow.activeInHierarchy) continue;
      const spriteNode = this._acquire(used, spriteFrame);

      const center = arrow.getWorldPosition(this._tmpCenter);
      const q = (arrow as any).getWorldRotation ? arrow.getWorldRotation() : null;
      const r = rotateByQuat(q, 1, 0, 0);
      const u = rotateByQuat(q, 0, 1, 0);
      this._tmpRight.set(
        center.x + r[0] * ARROW_HALF_W,
        center.y + r[1] * ARROW_HALF_W,
        center.z + r[2] * ARROW_HALF_W
      );
      this._tmpUp.set(
        center.x + u[0] * ARROW_HALF_H,
        center.y + u[1] * ARROW_HALF_H,
        center.z + u[2] * ARROW_HALF_H
      );
      const c = cam.convertToUINode(center, root, this._tmpOutC);
      const pr = cam.convertToUINode(this._tmpRight, root, this._tmpOutR);
      const pu = cam.convertToUINode(this._tmpUp, root, this._tmpOutU);
      const vx = pr.x - c.x;
      const vy = pr.y - c.y;
      const ux = pu.x - c.x;
      const uy = pu.y - c.y;
      const width = 2 * Math.hypot(vx, vy);
      const height = 2 * Math.hypot(ux, uy);
      if (!(width > 0.01) || !(height > 0.01) || !isFinite(c.x) || !isFinite(c.y)) {
        if (spriteNode.active) spriteNode.active = false;
        continue;
      }
      const angle = (Math.atan2(uy, ux) * 180) / Math.PI - 90;
      const tf = spriteNode.getComponent(UITransform);
      if (tf) tf.setContentSize(width, height);
      spriteNode.setPosition(c.x, c.y, 0);
      spriteNode.setRotationFromEuler(0, 0, angle);
      spriteNode.active = true;
      used++;
    }
    this._hideFrom(used);
  }

  destroy(): void {
    for (let i = 0; i < this._sprites.length; i++) {
      const n = this._sprites[i];
      if (n && n.isValid) n.destroy();
    }
    this._sprites = [];
    if (this._root && this._root.isValid) this._root.destroy();
    this._root = null;
  }
}

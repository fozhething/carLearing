// CarArrowOverlay：车顶箭头改 UI Sprite 绘制（世界→UI 投影、尺寸/朝向、隐藏与复用、层级顺序）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Node, Sprite, UITransform, Vec3 } from 'cc';
import { CarArrowOverlay, rotateByQuat } from '../assets/scripts/game/CarArrowOverlay';

type ArrowEntry = { node: any };

const S = Math.SQRT1_2;

function near(actual: number, expected: number, eps = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= eps, `期望 ${expected}，实际 ${actual}`);
}

function makeUiRoot(): { uiRoot: Node; layerUI: Node } {
  const uiRoot = new Node('UI');
  uiRoot.layer = 33554432;
  const tf = uiRoot.addComponent(UITransform);
  tf.setContentSize(720, 1560);
  const layerUI = new Node('LayerUI');
  layerUI.addComponent(UITransform);
  uiRoot.addChild(layerUI);
  return { uiRoot, layerUI };
}

/** 假相机：把世界 (x, z) 线性映射到 UI 坐标 (x*100, z*100) */
function makeCamera(): any {
  return {
    convertToUINode(wpos: Vec3, _uiNode: any, out: Vec3) {
      out.x = wpos.x * 100;
      out.y = wpos.z * 100;
      out.z = 0;
      return out;
    },
  };
}

function makeArrow(center: { x: number; y: number; z: number }, quat: any, active = true): any {
  return {
    activeInHierarchy: active,
    getWorldPosition(out: Vec3) {
      out.x = center.x;
      out.y = center.y;
      out.z = center.z;
      return out;
    },
    getWorldRotation() {
      return quat;
    },
  };
}

function makeEntry(arrow: any): ArrowEntry {
  return {
    node: {
      isValid: true,
      getChildByName(name: string) {
        return name === 'arrow' ? arrow : null;
      },
    } as any,
  };
}

const QX90 = { x: S, y: 0, z: 0, w: S };
const QY90X90 = { x: 0.5, y: 0.5, z: -0.5, w: 0.5 }; // 绕 Y 转 90° 后再绕 X 转 90°（车头朝 +X）

test('rotateByQuat：空值原样返回；绕 X 转 90° 把 +Y 转到 +Z、+X 不变', () => {
  assert.deepEqual(rotateByQuat(null, 1, 2, 3), [1, 2, 3]);
  const r = rotateByQuat(QX90, 1, 0, 0);
  near(r[0], 1);
  near(r[1], 0);
  near(r[2], 0);
  const u = rotateByQuat(QX90, 0, 1, 0);
  near(u[0], 0);
  near(u[1], 0);
  near(u[2], 1);
});

test('sync：创建 CarArrowLayer（UI 根下、LayerUI 之前），箭头按世界位姿投影出位置/尺寸/朝向', () => {
  const { uiRoot, layerUI } = makeUiRoot();
  const overlay = new CarArrowOverlay();
  const frame = { name: 'arrow-sf' };
  const arrow = makeArrow({ x: 1.2, y: 0.862, z: 3.4 }, QX90);

  overlay.sync([makeEntry(arrow)], makeCamera(), uiRoot, frame);

  const root = uiRoot.getChildByName('CarArrowLayer');
  assert.ok(root, '应创建 CarArrowLayer');
  assert.equal(root!.layer, uiRoot.layer, '层级应与 UI 根一致，供 UI 相机渲染');
  assert.equal(root!.getSiblingIndex(), 0, 'CarArrowLayer 应在 LayerUI 之前');
  assert.equal(layerUI.getSiblingIndex(), 1);
  assert.equal(overlay.layerRoot, root);
  near(root!.getComponent(UITransform)!.contentSize.width, 720);
  near(root!.getComponent(UITransform)!.contentSize.height, 1560);

  const spriteNode = root!.children[0];
  assert.ok(spriteNode, '应创建 1 个箭头 UI 节点');
  assert.equal(spriteNode.name, 'arrow_ui');
  assert.equal(spriteNode.active, true);
  assert.equal(spriteNode.layer, uiRoot.layer);
  assert.equal(spriteNode.getComponent(Sprite)!.spriteFrame, frame);
  const pos = spriteNode.getPosition();
  near(pos.x, 120); // 世界 x=1.2 → UI 120
  near(pos.y, 340); // 世界 z=3.4 → UI 340
  near(spriteNode.eulerAngles.z, 0); // 默认车头朝前：屏幕角度 0
  const size = spriteNode.getComponent(UITransform)!.contentSize;
  near(size.width, 2 * 0.392 * 100); // 78.4
  near(size.height, 2 * 0.64 * 100); // 128
});

test('sync：车头转向 +X 时箭头 UI 旋转 -90°，尺寸保持', () => {
  const { uiRoot } = makeUiRoot();
  const overlay = new CarArrowOverlay();
  const arrow = makeArrow({ x: 0, y: 0.862, z: 0 }, QY90X90);
  overlay.sync([makeEntry(arrow)], makeCamera(), uiRoot, {});

  const spriteNode = uiRoot.getChildByName('CarArrowLayer')!.children[0];
  near(spriteNode.eulerAngles.z, -90, 1e-3);
  const size = spriteNode.getComponent(UITransform)!.contentSize;
  near(size.width, 2 * 0.392 * 100);
  near(size.height, 2 * 0.64 * 100);
});

test('sync：隐藏的箭头（停车/车库）不显示；再次 sync 只复用已有节点并隐藏多余节点', () => {
  const { uiRoot } = makeUiRoot();
  const overlay = new CarArrowOverlay();
  const visible = makeArrow({ x: 0, y: 0, z: 0 }, QX90, true);
  const hidden = makeArrow({ x: 1, y: 0, z: 1 }, QX90, false);

  overlay.sync([makeEntry(visible), makeEntry(hidden)], makeCamera(), uiRoot, {});
  let root = uiRoot.getChildByName('CarArrowLayer')!;
  assert.equal(root.children.filter((n) => n.active).length, 1);

  overlay.sync([makeEntry(visible)], makeCamera(), uiRoot, {});
  assert.equal(root.children.length, 1, '不应重复创建节点');
  assert.equal(root.children[0].active, true);

  overlay.sync([], makeCamera(), uiRoot, {});
  assert.equal(root.children.filter((n) => n.active).length, 0, '无可显示箭头时应全部隐藏');

  // 换一个新的 UI 根：旧引用作废，新根下重建
  const second = makeUiRoot();
  overlay.sync([makeEntry(visible)], makeCamera(), second.uiRoot, {});
  assert.ok(second.uiRoot.getChildByName('CarArrowLayer'));
  assert.equal(second.uiRoot.getChildByName('CarArrowLayer'), overlay.layerRoot);
  root = second.uiRoot.getChildByName('CarArrowLayer')!;
  assert.equal(root.children.filter((n) => n.active).length, 1);
});

test('sync：缺少 spriteFrame / 相机 / UI 根时安全隐藏，不抛错；destroy 清理层节点', () => {
  const { uiRoot } = makeUiRoot();
  const overlay = new CarArrowOverlay();
  const arrow = makeArrow({ x: 0, y: 0, z: 0 }, QX90, true);

  assert.doesNotThrow(() => overlay.sync([makeEntry(arrow)], null, uiRoot, {}));
  assert.doesNotThrow(() => overlay.sync([makeEntry(arrow)], makeCamera(), uiRoot, null));
  assert.doesNotThrow(() => overlay.sync([makeEntry(arrow)], makeCamera(), null, {}));

  overlay.sync([makeEntry(arrow)], makeCamera(), uiRoot, {});
  const root = uiRoot.getChildByName('CarArrowLayer');
  assert.ok(root);
  overlay.destroy();
  assert.equal(overlay.layerRoot, null);
  assert.equal(root!.isValid, false);
});

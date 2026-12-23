// UI 分层管理：四层容器（UI / PopUp / Dialog / Notify），打开 / 复用 / 关闭 / toast
import { instantiate, Node, UITransform, Widget } from 'cc';
import { AssetsManager } from '../core/AssetsManager';
import { registerUICloseHandler, registerUIToastHandler } from './BaseComp';
import type { BaseComp } from './BaseComp';
import { LayerType, UIID } from './UITypes';
import { UI_CONFIG } from './GameUIConfig';
import { ToastManager } from './ToastManager';

const LAYER_ORDER: LayerType[] = [LayerType.UI, LayerType.PopUp, LayerType.Dialog, LayerType.Notify];
const LAYER_NAMES: Record<LayerType, string> = {
  [LayerType.UI]: 'LayerUI',
  [LayerType.PopUp]: 'LayerPopUp',
  [LayerType.Dialog]: 'LayerDialog',
  [LayerType.Notify]: 'LayerNotify',
};

export class LayerManager {
  private static _uiRoot: Node | null = null;
  private static _layers = new Map<LayerType, Node>();
  private static _opened = new Map<UIID, BaseComp>();
  private static _loading = new Map<UIID, Promise<BaseComp | null>>();

  /** 在 UI 根节点下确保 4 个层容器存在（已有则复用），顺序 UI → PopUp → Dialog → Notify */
  static init(uiRoot: Node | null): void {
    if (!uiRoot) {
      console.warn('[LayerManager] init: uiRoot 为空');
      return;
    }
    LayerManager._uiRoot = uiRoot;
    LayerManager._layers.clear();
    for (const type of LAYER_ORDER) {
      const name = LAYER_NAMES[type];
      let layer = uiRoot.getChildByName(name);
      if (!layer) {
        layer = new Node(name);
        if (!layer.getComponent(UITransform)) layer.addComponent(UITransform);
        const widget = layer.addComponent(Widget);
        widget.isAlignTop = true;
        widget.isAlignBottom = true;
        widget.isAlignLeft = true;
        widget.isAlignRight = true;
        uiRoot.addChild(layer);
      }
      LayerManager._layers.set(type, layer);
    }
  }

  static getLayer(type: LayerType): Node | null {
    return LayerManager._layers.get(type) || null;
  }

  static get(uiId: UIID): BaseComp | null {
    const comp = LayerManager._opened.get(uiId) || null;
    if (!comp) return null;
    if (!comp.node || !comp.node.isValid) {
      LayerManager._opened.delete(uiId);
      return null;
    }
    return comp;
  }

  static isOpen(uiId: UIID): boolean {
    return !!LayerManager.get(uiId);
  }

  /**
   * 打开页面/弹窗：
   * - 已打开且节点有效 → 置为同级最前并重新 onAdded(params)
   * - 正在加载同一 UIID → 复用进行中的加载
   * - 否则加载预制体 → 实例化 → addComponent → 挂到对应层 → onAdded(params)
   */
  static open(uiId: UIID, params?: any): Promise<BaseComp | null> {
    const cfg = UI_CONFIG[uiId];
    if (!cfg) {
      console.warn('[LayerManager] open: 未知 UIID', uiId);
      return Promise.resolve(null);
    }

    const existing = LayerManager.get(uiId);
    if (existing && existing.node) {
      const parent = existing.node.parent;
      if (parent) existing.node.setSiblingIndex(parent.children.length - 1);
      return Promise.resolve(existing.onAdded(params)).then(() => existing);
    }

    const loading = LayerManager._loading.get(uiId);
    if (loading) return loading;

    if (!LayerManager._layers.size) {
      console.warn('[LayerManager] open: 尚未 init');
      return Promise.resolve(null);
    }

    const p = (async (): Promise<BaseComp | null> => {
      try {
        const prefab = await AssetsManager.loadPrefab(cfg.bundle, cfg.prefab);
        const node = instantiate(prefab) as Node | null;
        if (!node) throw new Error(`instantiate 失败: ${cfg.prefab}`);
        const layerNode = LayerManager._layers.get(cfg.layer);
        if (!layerNode) throw new Error(`层容器不存在: ${cfg.layer}`);
        layerNode.addChild(node);
        const comp = node.addComponent(cfg.comp as any) as BaseComp;
        comp.uiId = uiId;
        LayerManager._opened.set(uiId, comp);
        await comp.onAdded(params);
        // onAdded 期间可能已自行关闭（例如关卡配置不存在）
        if (!comp.node || !comp.node.isValid) {
          LayerManager._opened.delete(uiId);
          return null;
        }
        return comp;
      } catch (e) {
        console.warn('[LayerManager] open 失败:', uiId, e);
        return null;
      } finally {
        LayerManager._loading.delete(uiId);
      }
    })();
    LayerManager._loading.set(uiId, p);
    return p;
  }

  /** 关闭页面/弹窗（幂等） */
  static close(uiId: UIID): void {
    const comp = LayerManager._opened.get(uiId);
    if (!comp) return;
    LayerManager._opened.delete(uiId);
    try {
      comp.onRemoved();
    } catch (e) {
      console.warn('[LayerManager] onRemoved 异常:', uiId, e);
    }
    const node = comp.node;
    if (node && node.isValid) node.destroy();
  }

  /** 关闭全部（或指定层）的已打开页面/弹窗 */
  static closeAll(layers?: LayerType[]): void {
    const ids: UIID[] = [];
    for (const [uiId] of LayerManager._opened) {
      const cfg = UI_CONFIG[uiId];
      if (!layers || (cfg && layers.indexOf(cfg.layer) >= 0)) ids.push(uiId);
    }
    for (const id of ids) LayerManager.close(id);
  }

  static toast(msg: string): void {
    ToastManager.show(msg);
  }

  /** 测试隔离：清空记录与容器引用 */
  static resetForTest(): void {
    LayerManager._opened.clear();
    LayerManager._loading.clear();
    LayerManager._layers.clear();
    LayerManager._uiRoot = null;
  }
}

// 注册回调用，避免 BaseComp ↔ LayerManager 循环依赖
registerUICloseHandler((uiId: UIID) => LayerManager.close(uiId));
registerUIToastHandler((msg: string) => LayerManager.toast(msg));

// 页面 / 弹窗基类：提供代码绑定按钮、设置文本、关闭自身等通用能力
import { Button, Component, Label, Node } from 'cc';
import { EventManager } from '../core/EventManager';
import type { UIID } from './UITypes';

type CloseHandler = (uiId: UIID) => void;
let _closeHandler: CloseHandler | null = null;

/** LayerManager 在模块加载时注册关闭实现，避免 BaseComp 与 LayerManager 循环依赖 */
export function registerUICloseHandler(handler: CloseHandler): void {
  _closeHandler = handler;
}

export class BaseComp extends Component {
  uiId: UIID | null = null;

  onAdded(_params?: any): void | Promise<void> {
    // 子类覆盖
  }

  onRemoved(): void {
    EventManager.targetOff(this);
  }

  closeSelf(): void {
    if (!this.uiId) return;
    if (_closeHandler) _closeHandler(this.uiId);
    else console.warn('[BaseComp] 关闭处理器未注册，无法关闭:', this.uiId);
  }

  /** 按节点路径绑定点击事件：有 Button 用 CLICK，否则退回 TOUCH_END；同一按钮重复绑定会先解绑 */
  protected bindClick(path: string, handler: Function): void {
    if (!this.node) return;
    const btn = this.node.getChildByPath(path);
    if (!btn) {
      console.warn(`[BaseComp] 找不到按钮节点: ${path} (${this.node.name})`);
      return;
    }
    if (btn.getComponent(Button)) {
      btn.off(Button.EventType.CLICK, handler as any, this);
      btn.on(Button.EventType.CLICK, handler as any, this);
    } else {
      btn.off(Node.EventType.TOUCH_END, handler as any, this);
      btn.on(Node.EventType.TOUCH_END, handler as any, this);
    }
  }

  protected getNode(path: string): Node | null {
    if (!this.node) return null;
    return this.node.getChildByPath(path);
  }

  protected getLabel(path: string): Label | null {
    const n = this.getNode(path);
    if (!n) return null;
    return n.getComponent(Label);
  }

  protected setLabel(path: string, text: string): void {
    const label = this.getLabel(path);
    if (!label) {
      console.warn(`[BaseComp] 找不到 Label: ${path} (${this.node ? this.node.name : 'null'})`);
      return;
    }
    label.string = text;
  }

  protected toast(msg: string): void {
    if (_toastHandler) _toastHandler(msg);
    else console.log('[Toast] ' + msg);
  }
}

type ToastHandler = (msg: string) => void;
let _toastHandler: ToastHandler | null = null;

export function registerUIToastHandler(handler: ToastHandler): void {
  _toastHandler = handler;
}

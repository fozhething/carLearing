// Toast：克隆场景 UI/ToastSysterm/ToastItem 显示提示，到时自动销毁
import { _decorator, Component, find, instantiate, Label, Node } from 'cc';

const { ccclass } = _decorator;

@ccclass('ToastTimer')
class ToastTimer extends Component {}

export class ToastManager {
  /**
   * 显示一条 toast（同屏可叠加）。
   * @returns 创建的 toast 节点；场景缺少 ToastSysterm/ToastItem 时降级为 console.log 并返回 null
   */
  static show(msg: string, duration = 2): Node | null {
    const root = find('UI/ToastSysterm');
    const template = root ? root.getChildByName('ToastItem') : null;
    if (!root || !template) {
      console.log('[Toast] ' + msg);
      return null;
    }
    const clone = instantiate(template) as Node | null;
    if (!clone) {
      console.log('[Toast] ' + msg);
      return null;
    }
    clone.active = true;
    const labelNode = clone.getChildByPath('bg/Label');
    const label = labelNode ? labelNode.getComponent(Label) : null;
    if (label) label.string = msg;
    root.addChild(clone);

    const timer = clone.addComponent(ToastTimer);
    timer.scheduleOnce(() => {
      if (clone.isValid) clone.destroy();
    }, duration);
    return clone;
  }
}

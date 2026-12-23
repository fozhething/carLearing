// 全局事件总线（纯 TypeScript，禁止 import 'cc'）

type Listener = {
  cb: (...args: any[]) => void;
  target: any;
  once: boolean;
};

export class EventManager {
  private static _listeners = new Map<string, Listener[]>();

  static on(event: string, cb: (...args: any[]) => void, target: any = null): void {
    if (!event || typeof cb !== 'function') return;
    const list = EventManager._listeners.get(event) || [];
    list.push({ cb, target, once: false });
    EventManager._listeners.set(event, list);
  }

  static once(event: string, cb: (...args: any[]) => void, target: any = null): void {
    if (!event || typeof cb !== 'function') return;
    const list = EventManager._listeners.get(event) || [];
    list.push({ cb, target, once: true });
    EventManager._listeners.set(event, list);
  }

  static off(event: string, cb?: (...args: any[]) => void, target?: any): void {
    const list = EventManager._listeners.get(event);
    if (!list) return;
    if (!cb) {
      // 只传事件名：清空该事件的全部监听
      if (target === undefined) {
        EventManager._listeners.delete(event);
      } else {
        EventManager._listeners.set(event, list.filter((l) => l.target !== target));
      }
      return;
    }
    const rest = list.filter((l) => {
      if (l.cb !== cb) return true;
      if (target !== undefined && l.target !== target) return true;
      return false;
    });
    if (rest.length) EventManager._listeners.set(event, rest);
    else EventManager._listeners.delete(event);
  }

  static targetOff(target: any): void {
    if (target === undefined || target === null) return;
    for (const [event, list] of Array.from(EventManager._listeners.entries())) {
      const rest = list.filter((l) => l.target !== target);
      if (rest.length) EventManager._listeners.set(event, rest);
      else EventManager._listeners.delete(event);
    }
  }

  static emit(event: string, ...args: any[]): void {
    const list = EventManager._listeners.get(event);
    if (!list || list.length === 0) return;
    // 快照遍历：emit 过程中新增/移除监听不影响本次调用
    const snapshot = list.slice();
    for (const l of snapshot) {
      if (l.once) {
        EventManager.off(event, l.cb, l.target);
      }
      l.cb.apply(l.target, args);
    }
  }

  static clear(): void {
    EventManager._listeners.clear();
  }

  static hasListener(event: string): boolean {
    const list = EventManager._listeners.get(event);
    return !!list && list.length > 0;
  }
}

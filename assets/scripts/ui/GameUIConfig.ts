// UI 映射表：UIID / LayerType / 预制体 / 脚本组件
import type { BaseComp } from './BaseComp';
import { LayerType, UIID } from './UITypes';
import { HomePage } from '../layers/HomePage';
import { GamePage } from '../layers/GamePage';
import { SettingPage } from '../popups/SettingPage';
import { SuccessPage } from '../popups/SuccessPage';
import { FailPage } from '../popups/FailPage';
import { RevivePage } from '../popups/RevivePage';
import { RefreshPage } from '../popups/RefreshPage';
import { SortPage } from '../popups/SortPage';
import { VipPage } from '../popups/VipPage';

export { LayerType, UIID };

export interface UIConfigItem {
  bundle: 'UI';
  prefab: string;
  layer: LayerType;
  comp: new () => BaseComp;
}

// comp 用 getter 延迟取类，避免「配置表 ↔ 页面类」在模块初始化期形成循环引用
export const UI_CONFIG: Record<UIID, UIConfigItem> = {
  [UIID.HomePage]: {
    bundle: 'UI',
    prefab: 'HomePage',
    layer: LayerType.UI,
    get comp() {
      return HomePage;
    },
  },
  [UIID.GamePage]: {
    bundle: 'UI',
    prefab: 'GamePage',
    layer: LayerType.UI,
    get comp() {
      return GamePage;
    },
  },
  [UIID.SettingPage]: {
    bundle: 'UI',
    prefab: 'SettingPage',
    layer: LayerType.PopUp,
    get comp() {
      return SettingPage;
    },
  },
  [UIID.SuccessPage]: {
    bundle: 'UI',
    prefab: 'SuccessPage',
    layer: LayerType.PopUp,
    get comp() {
      return SuccessPage;
    },
  },
  [UIID.FailPage]: {
    bundle: 'UI',
    prefab: 'FailPage',
    layer: LayerType.PopUp,
    get comp() {
      return FailPage;
    },
  },
  [UIID.RevivePage]: {
    bundle: 'UI',
    prefab: 'RevivePage',
    layer: LayerType.PopUp,
    get comp() {
      return RevivePage;
    },
  },
  [UIID.RefreshPage]: {
    bundle: 'UI',
    prefab: 'RefreshPage',
    layer: LayerType.PopUp,
    get comp() {
      return RefreshPage;
    },
  },
  [UIID.SortPage]: {
    bundle: 'UI',
    prefab: 'SortPage',
    layer: LayerType.PopUp,
    get comp() {
      return SortPage;
    },
  },
  [UIID.VipPage]: {
    bundle: 'UI',
    prefab: 'VipPage',
    layer: LayerType.PopUp,
    get comp() {
      return VipPage;
    },
  },
};

/** 启动预加载顺序固定的 9 个 UI */
export const ALL_UI_IDS: UIID[] = [
  UIID.HomePage,
  UIID.GamePage,
  UIID.SettingPage,
  UIID.SuccessPage,
  UIID.FailPage,
  UIID.RevivePage,
  UIID.RefreshPage,
  UIID.SortPage,
  UIID.VipPage,
];

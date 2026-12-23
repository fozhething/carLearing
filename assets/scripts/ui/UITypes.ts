// UI 基础枚举（独立模块，避免 GameUIConfig ↔ LayerManager 初始化期循环引用）

export enum UIID {
  HomePage = 'HomePage',
  GamePage = 'GamePage',
  SettingPage = 'SettingPage',
  SuccessPage = 'SuccessPage',
  FailPage = 'FailPage',
  RevivePage = 'RevivePage',
  RefreshPage = 'RefreshPage',
  SortPage = 'SortPage',
  VipPage = 'VipPage',
}

export enum LayerType {
  UI = 'UI',
  PopUp = 'PopUp',
  Dialog = 'Dialog',
  Notify = 'Notify',
}

// 玩法主页面：外壳 + 模型初始化 + 事件/弹窗流程协调（3D 棋盘表现层在第 4 次施工接入）
import { _decorator } from 'cc';
import { AnalyticsMock } from '../platform/AnalyticsMock';
import { AudioManager } from '../core/AudioManager';
import { ConfigLoader } from '../core/ConfigLoader';
import { EventManager } from '../core/EventManager';
import { GameEvent } from '../core/GameEvents';
import { UserData } from '../core/UserData';
import { MAX_LEVEL } from '../game/GameConstants';
import { GameModel } from '../game/GameModel';
import { BaseComp } from '../ui/BaseComp';
import { LayerManager } from '../ui/LayerManager';
import { UIID } from '../ui/GameUIConfig';

const { ccclass } = _decorator;

@ccclass('GamePage')
export class GamePage extends BaseComp {
  static current: GamePage | null = null;

  private _model: GameModel = new GameModel();
  private _levelId = 0;
  private _enterToken = 0;
  private _choosingVip = false;
  private _eventsBound = false;
  /** 第 4 次施工替换为真实 BoardView 实例；本阶段所有调用都按可选处理 */
  private _board: any = null;

  // -------------------------------------------------------------------------
  // 生命周期
  // -------------------------------------------------------------------------
  async onAdded(params?: { level?: number }): Promise<void> {
    GamePage.current = this;
    this._bindUi();
    this._bindModelEvents();
    this._setChooseTip(false);
    const level = params && typeof params.level === 'number' ? params.level : UserData.data.level;
    const ok = await this.enterLevel(level);
    if (!ok) this.closeSelf();
  }

  onRemoved(): void {
    this._cleanup();
    super.onRemoved();
  }

  onDestroy(): void {
    this._cleanup();
  }

  private _cleanup(): void {
    if (GamePage.current === this) GamePage.current = null;
    this._enterToken++;
    EventManager.targetOff(this);
    this._eventsBound = false;
    this._choosingVip = false;
    const board: any = this._board;
    if (board) {
      if (typeof board.clearLevel === 'function') board.clearLevel();
      else if (typeof board.clear === 'function') board.clear();
    }
  }

  private _bindUi(): void {
    this.bindClick('btn_setting', this.settingClick);
    this.bindClick('btn_shuaxin', this.refreshClick);
    this.bindClick('btn_paixu', this.sortClick);
    this.bindClick('btn_xiaochu', this.vipClick);
  }

  private _bindModelEvents(): void {
    if (this._eventsBound) return;
    this._eventsBound = true;
    EventManager.on(GameEvent.LEVEL_WIN, this.onLevelWin, this);
    EventManager.on(GameEvent.LEVEL_FAIL, this.onLevelFail, this);
  }

  update(dt: number): void {
    this._model.tick(dt);
    const board: any = this._board;
    if (board && typeof board.tick === 'function') board.tick(dt);
  }

  // -------------------------------------------------------------------------
  // 关卡进入 / 重开 / 下一关
  // -------------------------------------------------------------------------
  async enterLevel(levelId: number): Promise<boolean> {
    const token = ++this._enterToken;
    this._closeConflictingPopups();

    const cfg = ConfigLoader.getLevel(levelId);
    if (!cfg) {
      if (this.isValid && this._enterToken === token) {
        this.toast('关卡正在制作中');
      }
      return false;
    }
    // await 之后校验竞态与有效性
    if (!this.isValid || token !== this._enterToken) return false;

    const board: any = this._board;
    if (board && typeof board.clearLevel === 'function') board.clearLevel();

    this._levelId = levelId;
    this._choosingVip = false;
    this._setChooseTip(false);
    this._model.initLevel(cfg);
    this.setLabel('leveltext', `第${levelId}关`);

    if (board && typeof board.buildLevel === 'function') {
      board.buildLevel(cfg, this._model);
    }

    this.setPaused(false);
    AnalyticsMock.trackStartLevel(levelId);
    return true;
  }

  async restartLevel(): Promise<boolean> {
    this._closeSettlementPopups();
    LayerManager.close(UIID.RefreshPage);
    LayerManager.close(UIID.SortPage);
    LayerManager.close(UIID.VipPage);
    LayerManager.close(UIID.SettingPage);
    const target = this._levelId > 0 ? this._levelId : UserData.data.level;
    EventManager.emit(GameEvent.LEVEL_RESTART, { levelId: target });
    return this.enterLevel(target);
  }

  async enterNextLevel(): Promise<boolean> {
    LayerManager.close(UIID.SuccessPage);
    const target = UserData.data.level;
    if (target > MAX_LEVEL || !ConfigLoader.getLevel(target)) {
      this.toast('关卡正在制作中');
      this.closeSelf();
      LayerManager.open(UIID.HomePage);
      return false;
    }
    return this.enterLevel(target);
  }

  private _closeSettlementPopups(): void {
    LayerManager.close(UIID.SuccessPage);
    LayerManager.close(UIID.FailPage);
    LayerManager.close(UIID.RevivePage);
  }

  private _closeConflictingPopups(): void {
    this._closeSettlementPopups();
    LayerManager.close(UIID.RefreshPage);
    LayerManager.close(UIID.SortPage);
    LayerManager.close(UIID.VipPage);
    LayerManager.close(UIID.SettingPage);
  }

  // -------------------------------------------------------------------------
  // 按钮回调
  // -------------------------------------------------------------------------
  private settingClick(): void {
    AudioManager.playOneShot('button_ok');
    this.setPaused(true);
    LayerManager.open(UIID.SettingPage, { fromGame: true });
  }

  private _canOpenTool(): boolean {
    const m = this._model;
    return m.status === 'playing' && !m.isPaused && !m.isSettled;
  }

  private refreshClick(): void {
    if (!this._canOpenTool()) return;
    AudioManager.playOneShot('button_ok');
    this.setPaused(true);
    LayerManager.open(UIID.RefreshPage);
  }

  private sortClick(): void {
    if (!this._canOpenTool()) return;
    AudioManager.playOneShot('button_ok');
    this.setPaused(true);
    LayerManager.open(UIID.SortPage);
  }

  private vipClick(): void {
    if (!this._canOpenTool()) return;
    if (!this._model.canUseHelicopter()) {
      this.toast('VIP车位占用');
      return;
    }
    AudioManager.playOneShot('button_ok');
    this.setPaused(true);
    LayerManager.open(UIID.VipPage);
  }

  // -------------------------------------------------------------------------
  // 模型事件
  // -------------------------------------------------------------------------
  private onLevelWin(payload?: { levelId?: number }): void {
    const levelId = payload && typeof payload.levelId === 'number' ? payload.levelId : this._levelId;
    LayerManager.close(UIID.RevivePage);
    LayerManager.close(UIID.FailPage);
    this._choosingVip = false;
    this._setChooseTip(false);
    UserData.completeLevel(levelId);
    AnalyticsMock.trackFinishLevel(levelId, 'win');
    LayerManager.open(UIID.SuccessPage, { levelId });
  }

  private onLevelFail(): void {
    LayerManager.close(UIID.RefreshPage);
    LayerManager.close(UIID.SortPage);
    LayerManager.close(UIID.VipPage);
    LayerManager.close(UIID.SettingPage);
    LayerManager.close(UIID.FailPage);
    this._choosingVip = false;
    this._setChooseTip(false);
    AnalyticsMock.trackFinishLevel(this._levelId, 'fail');
    LayerManager.open(UIID.RevivePage, { levelId: this._levelId });
  }

  // -------------------------------------------------------------------------
  // 公开接口（供弹窗 / 测试 / GM 调用）
  // -------------------------------------------------------------------------
  setPaused(paused: boolean): void {
    this._model.setPaused(!!paused);
    const board: any = this._board;
    if (board && typeof board.setInteractionGuard === 'function') {
      // 第 4 次施工接入真实交互 guard
    }
  }

  reviveFromFail(): boolean {
    if (this._model.status !== 'fail') return false;
    const ok = this._model.revive();
    if (!ok) return false;
    this._choosingVip = false;
    this._setChooseTip(false);
    const board: any = this._board;
    if (board && typeof board.refreshRoles === 'function') board.refreshRoles(this._model.roleQueue);
    this.setPaused(false);
    return (this._model.status as string) === 'playing';
  }

  applyRefreshColors(): void {
    const changes = this._model.refreshCarColors();
    const board: any = this._board;
    if (board && typeof board.applyCarColors === 'function') board.applyCarColors(changes);
    this.setPaused(false);
  }

  applySortRoles(): void {
    this._model.sortRoleQueue();
    const board: any = this._board;
    if (board && typeof board.refreshRoles === 'function') board.refreshRoles(this._model.roleQueue);
    this.setPaused(false);
  }

  beginChooseVipTarget(): void {
    this._choosingVip = true;
    this._setChooseTip(true);
    const board: any = this._board;
    if (board && typeof board.setChoosingVip === 'function') board.setChoosingVip(true);
  }

  unlockParking(index: number, method: 'share' | 'ad'): boolean {
    return this._model.unlockParking(index, method);
  }

  getLevelId(): number {
    return this._levelId;
  }

  getModel(): GameModel {
    return this._model;
  }

  /** 是否处于“选择直升机目标车辆”状态（第 4 次施工点击车辆时使用） */
  isChoosingVip(): boolean {
    return this._choosingVip;
  }

  private _setChooseTip(active: boolean): void {
    const tip = this.getNode('chooseTip');
    if (tip) tip.active = active;
  }
}

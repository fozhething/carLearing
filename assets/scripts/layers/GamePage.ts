// 玩法主页面：流程协调器（UI 事件 / 模型事件 / BoardView 表现调度）
import { _decorator, Camera, find } from 'cc';
import { Analytics } from '../platform/Analytics';
import { AudioManager } from '../core/AudioManager';
import { ConfigLoader } from '../core/ConfigLoader';
import { EventManager } from '../core/EventManager';
import { GameEvent } from '../core/GameEvents';
import { UserData } from '../core/UserData';
import { BoardCallbacks, BoardDeps, BoardView } from '../game/BoardView';
import { MAX_LEVEL } from '../game/GameConstants';
import { GameModel } from '../game/GameModel';
import { PlatformManager } from '../platform/PlatformManager';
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
  private _board: BoardView | null = null;
  private _processingBoarding = false;
  private _paused = false;
  private _winHandled = false;
  private _failHandled = false;
  private _building = false;

  // -------------------------------------------------------------------------
  // 生命周期
  // -------------------------------------------------------------------------
  async onAdded(params?: { level?: number }): Promise<void> {
    GamePage.current = this;
    this._bindUi();
    this._bindBoard();
    this._bindModelEvents();
    this._setChooseTip(false);

    const level = params && typeof params.level === 'number' ? params.level : UserData.data.level;
    const tokenBefore = this._enterToken;
    const ok = await this.enterLevel(level);
    if (!ok && GamePage.current === this && this._enterToken === tokenBefore + 1) {
      this.closeSelf();
    }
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
    this._processingBoarding = false;
    this._paused = false;
    this._winHandled = false;
    this._failHandled = false;
    this._building = false;
    const board = this._board;
    if (board && board.isValid) board.clearLevel();
  }

  private _bindUi(): void {
    this.bindClick('btn_setting', this.settingClick);
    this.bindClick('btn_shuaxin', this.refreshClick);
    this.bindClick('btn_paixu', this.sortClick);
    this.bindClick('btn_xiaochu', this.vipClick);
  }

  private _ensureBoard(): BoardView | null {
    if (this._board && this._board.isValid) return this._board;
    const scene = find('Scene');
    if (!scene) return null;
    let board = scene.getComponent(BoardView);
    if (!board) board = scene.addComponent(BoardView);
    this._board = board;
    return board;
  }

  private _boardCallbacks(): Partial<BoardCallbacks> {
    return {
      onCarTap: (carId: string) => this.onCarTap(carId),
      onParkingTap: (index: number) => this.onParkingTap(index),
      onRoleReady: () => this.onRoleReady(),
      onDispenseDone: (carId: string) => {
        this._model.finishDispense(carId);
      },
      onMoveDone: (carId: string) => {
        this._model.finishCarMove(carId);
      },
      onExitDone: (carId: string) => {
        this._model.finishCarExit(carId);
      },
      onHelicopterDone: (carId: string) => {
        this._model.finishCarMove(carId);
        this.setPaused(false);
      },
    };
  }

  private _bindBoard(): void {
    const board = this._ensureBoard();
    if (!board) return;
    const scene = find('Scene');
    const cameraNode = find('Main Camera');
    const camera = cameraNode ? cameraNode.getComponent(Camera) : null;
    const deps: BoardDeps = {
      levelsRoot: scene ? scene.getChildByName('Levels') : null,
      rolesRoot: scene ? scene.getChildByName('Roles') : null,
      parkingsRoot: scene ? scene.getChildByName('Parkings') : null,
      camera: camera || null,
      helicopterRoot: scene ? scene.getChildByPath('helicopterPoint/helicopter') : null,
      callbacks: this._boardCallbacks(),
      interactionGuard: () => this._isInteractBlocked(),
    };
    board.bind(deps);
  }

  private _bindModelEvents(): void {
    if (this._eventsBound) return;
    this._eventsBound = true;
    EventManager.on(GameEvent.LEVEL_WIN, this.onLevelWin, this);
    EventManager.on(GameEvent.LEVEL_FAIL, this.onLevelFail, this);
    EventManager.on(GameEvent.GARAGE_DISPENSED, this.onGarageDispensed, this);
    EventManager.on(GameEvent.PARKING_FREED, this.onParkingFreed, this);
    EventManager.on(GameEvent.PARKING_UNLOCKED, this.onParkingUnlocked, this);
    EventManager.on(GameEvent.ROLE_QUEUE_CHANGED, this.onRoleQueueChanged, this);
    EventManager.on(GameEvent.CAR_COLOR_REFRESHED, this.onCarColorRefreshed, this);
    EventManager.on(GameEvent.CAR_PARKED, this.onCarParked, this);
  }

  update(dt: number): void {
    // 进关构建（等待预制体/场景节点）期间不推进模型，避免车库在表现层尚未建好前提前出车
    if (!this._building) this._model.tick(dt);
    const board = this._board;
    if (board && board.isValid) board.tick(dt);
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
    if (!this.isValid || token !== this._enterToken) return false;

    const board = this._ensureBoard();
    if (board) board.clearLevel();

    this._levelId = levelId;
    this._choosingVip = false;
    this._processingBoarding = false;
    this._winHandled = false;
    this._failHandled = false;
    this._setChooseTip(false);
    if (board) board.setChoosingVip(false);

    this._building = true;
    try {
      this._model.initLevel(cfg);
      this.setLabel('leveltext', `第${levelId}关`);
      this.setPaused(false);

      if (board) {
        await board.buildLevel(cfg, this._model, this._boardCallbacks());
        if (!this.isValid || token !== this._enterToken) return false;
      }
    } finally {
      // 仅当没有新的 enterLevel 接管时才清除，避免旧请求把新请求的构建标记清掉
      if (this._enterToken === token) this._building = false;
    }

    Analytics.trackStartLevel(levelId);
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
  // 模型事件（只改 UI / 槽位视觉，表演由点击/onRoleReady 返回值驱动）
  // -------------------------------------------------------------------------
  private onLevelWin(payload?: { levelId?: number }): void {
    if (this._winHandled) return;
    this._winHandled = true;
    const levelId = payload && typeof payload.levelId === 'number' ? payload.levelId : this._levelId;
    LayerManager.close(UIID.RevivePage);
    LayerManager.close(UIID.FailPage);
    this._choosingVip = false;
    this._setChooseTip(false);
    const board = this._board;
    if (board) board.setChoosingVip(false);
    UserData.completeLevel(levelId);
    Analytics.trackFinishLevel(levelId, 'win');
    LayerManager.open(UIID.SuccessPage, { levelId });
    // SuccessPage 展示期间后台预热下一关节点池，点「下一关」时更流畅
    const nextCfg = ConfigLoader.getLevel(UserData.data.level);
    if (nextCfg && board && board.isValid) void board.prewarmLevel(nextCfg);
  }

  private onLevelFail(): void {
    if (this._failHandled) return;
    this._failHandled = true;
    LayerManager.close(UIID.RefreshPage);
    LayerManager.close(UIID.SortPage);
    LayerManager.close(UIID.VipPage);
    LayerManager.close(UIID.SettingPage);
    LayerManager.close(UIID.FailPage);
    this._choosingVip = false;
    this._setChooseTip(false);
    const board = this._board;
    if (board) board.setChoosingVip(false);
    Analytics.trackFinishLevel(this._levelId, 'fail');
    LayerManager.open(UIID.RevivePage, { levelId: this._levelId });
  }

  private onGarageDispensed(payload: { garageId: string; carId: string; remaining: number }): void {
    const board = this._board;
    if (!board) {
      this._model.finishDispense(payload.carId);
      return;
    }
    board.playGarageDispense(payload.garageId, payload.carId, payload.remaining, () => {
      this._model.finishDispense(payload.carId);
    });
  }

  private onParkingFreed(payload: { index: number; state: 'locked' | 'empty' | 'inuse' }): void {
    const board = this._board;
    if (board) board.setSlotState(payload.index, payload.state);
  }

  private onParkingUnlocked(payload: { index: number; method: string }): void {
    const board = this._board;
    if (board) board.setSlotState(payload.index, 'empty');
    this._retryBoarding();
  }

  private onRoleQueueChanged(payload: { queue: any[] }): void {
    const board = this._board;
    if (board) board.refreshRoles(payload.queue);
    this._retryBoarding();
  }

  private onCarColorRefreshed(payload: { changes: Array<{ carId: string; color: any }> }): void {
    const board = this._board;
    if (board) board.applyCarColors(payload.changes);
  }

  private onCarParked(): void {
    this._retryBoarding();
  }

  // -------------------------------------------------------------------------
  // BoardView 回调：点车 / 点车位 / 乘客到达
  // -------------------------------------------------------------------------
  private onCarTap(carId: string): void {
    const model = this._model;
    const board = this._board;
    if (this._choosingVip) {
      // 选车状态保持暂停；点击目标时临时放开模型暂停以执行起飞
      model.setPaused(false);
      if (model.startHelicopter(carId)) {
        this._choosingVip = false;
        this._setChooseTip(false);
        if (board) {
          board.setChoosingVip(false);
          board.playHelicopter(carId, () => {
            model.finishCarMove(carId);
            this.setPaused(false);
          });
        } else {
          model.finishCarMove(carId);
          this.setPaused(false);
        }
      } else {
        this.setPaused(false);
        this.toast('VIP车位占用');
        this._choosingVip = false;
        this._setChooseTip(false);
        if (board) board.setChoosingVip(false);
      }
      return;
    }

    const r = model.handleCarTap(carId);
    if (r.kind === 'blocked') {
      if (board) board.playBlocked(carId, r.pushDistance);
    } else if (r.kind === 'no-parking') {
      this.toast('没有车位了');
    } else if (r.kind === 'move') {
      AudioManager.playOneShot('button_ok', 0.8);
      if (board) {
        board.playMoveToParking(carId, r.slotIndex, () => {
          model.finishCarMove(carId);
        });
      } else {
        model.finishCarMove(carId);
      }
    }
  }

  private onParkingTap(index: number): void {
    const model = this._model;
    if (index === 4) {
      PlatformManager.instance.shareGame(
        () => {
          if (!this.isValid || this._model !== model) return;
          if (this._unlockParkingAndTrack(4, 'share')) this.setPaused(false);
        },
        () => {
          if (!this.isValid || this._model !== model) return;
          this.toast('分享未完成');
        }
      );
    } else if (index === 5 || index === 6) {
      const scene = index === 5 ? 'unlock5' : 'unlock6';
      Analytics.trackAdClick(scene);
      PlatformManager.instance.showVideoAd(
        () => {
          if (!this.isValid || this._model !== model) return;
          this._unlockParkingAndTrack(index, 'ad');
        },
        () => {
          if (!this.isValid || this._model !== model) return;
          this.toast('视频播放未完成！');
        },
        { scene }
      );
    }
  }

  private onRoleReady(): void {
    if (this._processingBoarding) return;
    this._processingBoarding = true;
    try {
      const model = this._model;
      const board = this._board;
      if (model.status !== 'playing') return;
      const r = model.processBoarding();
      if (r.kind === 'boarded') {
        AudioManager.playOneShot('button_ok', 0.45);
        if (board) {
          board.playBoardRole(r.carId, r.roleNum - 1, () => {
            if (r.full) {
              board.playCarExit(r.carId, () => {
                model.finishCarExit(r.carId);
              });
            }
          });
          board.refreshRoles(model.roleQueue);
        } else if (r.full) {
          model.finishCarExit(r.carId);
        }
      }
    } finally {
      this._processingBoarding = false;
    }
  }

  private _retryBoarding(): void {
    if (this._processingBoarding) return;
    const board = this._board;
    if (!board) return;
    if (!board.isRoleFrontReady()) return;
    if (this._model.status !== 'playing') return;
    this.onRoleReady();
  }

  // -------------------------------------------------------------------------
  // 公开接口（供弹窗 / 测试 / GM 调用）
  // -------------------------------------------------------------------------
  setPaused(paused: boolean): void {
    this._paused = !!paused;
    this._model.setPaused(this._paused);
    const board = this._board;
    if (board && board.isValid) board.setInteractionGuard(() => this._isInteractBlocked());
  }

  reviveFromFail(): boolean {
    if (this._model.status !== 'fail') return false;
    const ok = this._model.revive();
    if (!ok) return false;
    this._failHandled = false;
    this._winHandled = false;
    this._choosingVip = false;
    this._setChooseTip(false);
    const board = this._board;
    if (board) {
      board.setChoosingVip(false);
      board.refreshRoles(this._model.roleQueue);
    }
    this.setPaused(false);
    return (this._model.status as string) === 'playing';
  }

  applyRefreshColors(): void {
    this._model.refreshCarColors();
    this.setPaused(false);
  }

  applySortRoles(): void {
    this._model.sortRoleQueue();
    this.setPaused(false);
  }

  beginChooseVipTarget(): void {
    this._choosingVip = true;
    this._setChooseTip(true);
    const board = this._board;
    if (board) board.setChoosingVip(true);
  }

  unlockParking(index: number, method: 'share' | 'ad'): boolean {
    return this._unlockParkingAndTrack(index, method);
  }

  /** 统一走模型解锁并上报 parking_unlock（share/ad） */
  private _unlockParkingAndTrack(index: number, method: 'share' | 'ad'): boolean {
    const ok = this._model.unlockParking(index, method);
    if (ok) Analytics.trackParkingUnlock(index, method);
    return ok;
  }

  getLevelId(): number {
    return this._levelId;
  }

  getModel(): GameModel {
    return this._model;
  }

  isChoosingVip(): boolean {
    return this._choosingVip;
  }

  getBoard(): BoardView | null {
    return this._board;
  }

  private _isInteractBlocked(): boolean {
    const m = this._model;
    if (!m || m.status !== 'playing' || m.isSettled) return true;
    if ((m.isPaused || this._paused) && !this._choosingVip) return true;
    return false;
  }

  private _setChooseTip(active: boolean): void {
    const tip = this.getNode('chooseTip');
    if (tip) tip.active = active;
  }
}

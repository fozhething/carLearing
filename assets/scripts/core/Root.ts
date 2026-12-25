// 场景唯一入口（挂在场景 Scene 节点）：初始化基础设施并驱动加载进度 → 打开首页
import { _decorator, AudioSource, Component, find, Game, game, Label, Node, ProgressBar, profiler } from 'cc';
import { BoardView } from '../game/BoardView';
import { CAR_COLORS } from '../game/GameTypes';
import { getQuality, setQualityTier, tierFromBenchmark } from '../game/PerfConfig';
import { RoleView } from '../game/RoleView';
import { GMLayer } from '../layers/GMLayer';
import { LoadingLayer } from '../layers/LoadingLayer';
import { PlatformManager } from '../platform/PlatformManager';
import { ALL_UI_IDS, UI_CONFIG } from '../ui/GameUIConfig';
import { LayerManager } from '../ui/LayerManager';
import { AssetsManager } from './AssetsManager';
import { AudioManager } from './AudioManager';
import { ConfigLoader } from './ConfigLoader';
import { UserData } from './UserData';

const { ccclass, property } = _decorator;

const START_BUNDLES = ['Audio', 'UI', 'CarColorsCharacter', 'CarColorsCars'];

@ccclass('Root')
export class Root extends Component {
  /** 构建调试开关：勾选后，本次构建包启动时显示 Cocos 性能面板（FPS/DrawCall/GFX Texture Mem 等）；发布前请取消勾选 */
  @property({
    displayName: '显示性能面板（调试）',
    tooltip: '勾选后，构建出的包启动时会显示 Cocos 性能面板（FPS、DrawCall、GFX Texture Mem 等）；仅调试/验收用，发布前请取消勾选',
  })
  debugShowProfiler = false;

  private _loadingNode: Node | null = null;
  private _loadingLayer: LoadingLayer | null = null;
  private _progressBar: ProgressBar | null = null;
  private _loadingText: Label | null = null;
  private _started = false;
  private _bootstrapped = false;
  private _gmScheduled = false;
  private _appLifecycleBound = false;

  onLoad(): void {
    this._collectRefs();
  }

  private _collectRefs(): void {
    this._loadingNode = this._loadingNode || find('UI/BundleLoading');
    if (!this._loadingNode) return;
    if (!this._loadingLayer) {
      this._loadingLayer =
        this._loadingNode.getComponent(LoadingLayer) || this._loadingNode.addComponent(LoadingLayer);
    }
    if (!this._progressBar) {
      const barNode = this._loadingNode.getChildByName('ProgressBar');
      this._progressBar = barNode ? barNode.getComponent(ProgressBar) : null;
    }
    if (!this._loadingText) {
      const textNode = this._loadingNode.getChildByName('Text');
      this._loadingText = textNode ? textNode.getComponent(Label) : null;
    }
  }

  start(): void {
    if (this._started) return;
    this._started = true;
    this._collectRefs();
    if (this.debugShowProfiler && profiler && typeof profiler.showStats === 'function') {
      try {
        profiler.showStats();
      } catch (e) {
        // 性能面板只用于调试，失败不影响游戏启动
      }
    }
    // 启动时按设备 benchmarkLevel 选画质档（低端机降角色同屏上限/帧率）
    try {
      setQualityTier(tierFromBenchmark(PlatformManager.instance.getBenchmarkLevel()));
      game.frameRate = getQuality().targetFps;
    } catch (e) {
      setQualityTier('high');
    }
    UserData.load();
    PlatformManager.instance.init();
    AudioManager.init(this.node.addComponent(AudioSource) as AudioSource);
    this._bindAppLifecycle();
    LayerManager.init(find('UI'));
    if (this._loadingLayer) this._loadingLayer.show();
    else if (this._loadingNode) this._loadingNode.active = true;
    void this._runStartup();
  }

  private async _runStartup(): Promise<void> {
    try {
      await this.bootstrapGame((progress, text) => this._applyProgress(progress, text));
      AudioManager.playBgm('bgm');
      if (this._loadingLayer) this._loadingLayer.hide();
      else if (this._loadingNode) this._loadingNode.active = false;
      await LayerManager.open(ALL_UI_IDS[0]);
      this._tryScheduleGm();
    } catch (e) {
      console.error('[Root] 资源加载失败:', e);
      this._applyProgress(0, '资源加载失败');
      if (this._loadingText) this._loadingText.string = '资源加载失败';
      LayerManager.toast('资源加载失败，请重启');
    }
  }

  /** 绑定切后台/回前台与系统音频打断：暂停/恢复 BGM（小游戏平台不会自动替游戏暂停音频） */
  private _bindAppLifecycle(): void {
    if (this._appLifecycleBound) return;
    this._appLifecycleBound = true;
    const g: any = game as any;
    if (g && typeof g.on === 'function') {
      g.on(Game.EVENT_HIDE, AudioManager.onAppHide);
      g.on(Game.EVENT_SHOW, AudioManager.onAppShow);
    }
    const sdk: any = (globalThis as any).wx || (globalThis as any).tt;
    if (sdk) {
      try {
        if (typeof sdk.onAudioInterruptionBegin === 'function') sdk.onAudioInterruptionBegin(AudioManager.onAppHide);
        if (typeof sdk.onAudioInterruptionEnd === 'function') sdk.onAudioInterruptionEnd(AudioManager.onAppShow);
      } catch (e) {
        // 平台不支持音频打断事件时忽略
      }
    }
  }

  /** 启动后检测 ?gm=1，延时 0.05s 打开 GM 调试层（只调度一次） */
  private _tryScheduleGm(): void {
    if (this._gmScheduled) return;
    const g: any = globalThis as any;
    const loc = g ? g.location : null;
    if (!loc) return;
    const search = typeof loc.search === 'string' ? loc.search : '';
    const href = typeof loc.href === 'string' ? loc.href : '';
    if (search.indexOf('gm=1') < 0 && href.indexOf('gm=1') < 0) return;
    this._gmScheduled = true;
    this.scheduleOnce(() => {
      if (!this.node || !this.node.isValid) return;
      GMLayer.open();
    }, 0.05);
  }

  private _applyProgress(progress: number, text?: string): void {
    let p = typeof progress === 'number' && isFinite(progress) ? progress : 0;
    if (p < 0) p = 0;
    if (p > 1) p = 1;
    if (p === 0) p = 0;
    if (this._loadingLayer) {
      this._loadingLayer.setProgress(p, text);
      return;
    }
    if (this._progressBar) this._progressBar.progress = p;
    if (text !== undefined && this._loadingText) this._loadingText.string = text;
  }

  /** 加载 bundles → 关卡配置 → UI 预制体 → 角色与材质 → 车与车库 → 音频；进度 0~1 */
  async bootstrapGame(onProgress?: (progress: number, text?: string) => void): Promise<void> {
    if (this._bootstrapped) return;
    const report = (p: number, text?: string): void => {
      if (onProgress) onProgress(p, text);
    };

    // 1. bundles
    report(0, `资源包 0/${START_BUNDLES.length}`);
    await AssetsManager.preloadBundles(START_BUNDLES, (loaded, total) => {
      report((0.3 * loaded) / total, `资源包 ${loaded}/${total}`);
    });

    // 2. 关卡配置
    report(0.32, '加载关卡配置');
    await ConfigLoader.loadAll();
    report(0.4, '加载关卡配置');

    // 3. UI 预制体（9 个）
    const uiTotal = ALL_UI_IDS.length;
    report(0.4, `初始化 UI 0/${uiTotal}`);
    for (let i = 0; i < uiTotal; i++) {
      const cfg = UI_CONFIG[ALL_UI_IDS[i]];
      await AssetsManager.loadPrefab(cfg.bundle, cfg.prefab);
      report(0.4 + (0.35 * (i + 1)) / uiTotal, `初始化 UI ${i + 1}/${uiTotal}`);
    }

    // 4. 角色预制体 + 8 个角色材质
    report(0.76, '加载角色');
    const characterTasks: Array<Promise<any>> = [
      AssetsManager.loadPrefab('CarColorsCharacter', 'character_man'),
    ];
    for (let i = 0; i < CAR_COLORS.length; i++) {
      characterTasks.push(
        AssetsManager.loadMaterial('CarColorsCharacter', `materials/${CAR_COLORS[i].toLowerCase()}`)
      );
    }
    // 同时把材质填入 RoleView 缓存，首个关卡 buildLevel 不再重复等待材质加载
    characterTasks.push(RoleView.preloadMaterials());
    await Promise.all(characterTasks);
    report(0.86, '加载角色');

    // 5. 车预制体 + 车库
    report(0.87, '加载车辆');
    await Promise.all([
      AssetsManager.loadPrefab('CarColorsCars', 'Sedan'),
      AssetsManager.loadPrefab('CarColorsCars', 'Bus'),
      AssetsManager.loadPrefab('CarColorsCars', 'Minivan'),
      AssetsManager.loadPrefab('CarColorsCars', 'carbox'),
    ]);
    report(0.94, '加载车辆');

    // 6. 音频
    report(0.96, '加载音频');
    await AudioManager.loadClips(['bgm', 'button_ok']);

    // 7. 在加载页内预热当前存档关卡的车辆/角色节点池，进入游戏时直接复用
    const savedCfg = ConfigLoader.getLevel(UserData.data.level);
    if (savedCfg) {
      const board = this._getPrewarmBoard();
      if (board) {
        await board.prewarmLevel(savedCfg, (done, total) => {
          const ratio = total > 0 ? done / total : 1;
          report(0.96 + 0.03 * ratio, total > 0 ? `准备关卡 ${done}/${total}` : '准备关卡完成');
        });
      }
    }

    report(1, '加载完成');
    this._bootstrapped = true;
  }

  private _getPrewarmBoard(): BoardView | null {
    const scene = find('Scene');
    if (!scene) return null;
    let board = scene.getComponent(BoardView);
    if (!board) board = scene.addComponent(BoardView);
    return board;
  }
}

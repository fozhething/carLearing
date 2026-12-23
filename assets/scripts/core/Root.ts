// 场景唯一入口（挂在场景 Scene 节点）：初始化基础设施并驱动加载进度 → 打开首页
import { _decorator, AudioSource, Component, find, Label, Node, ProgressBar } from 'cc';
import { CAR_COLORS } from '../game/GameTypes';
import { LoadingLayer } from '../layers/LoadingLayer';
import { ALL_UI_IDS, UI_CONFIG } from '../ui/GameUIConfig';
import { LayerManager } from '../ui/LayerManager';
import { AssetsManager } from './AssetsManager';
import { AudioManager } from './AudioManager';
import { ConfigLoader } from './ConfigLoader';
import { UserData } from './UserData';

const { ccclass } = _decorator;

const START_BUNDLES = ['Audio', 'UI', 'CarColorsCharacter', 'CarColorsCars'];

@ccclass('Root')
export class Root extends Component {
  private _loadingNode: Node | null = null;
  private _loadingLayer: LoadingLayer | null = null;
  private _progressBar: ProgressBar | null = null;
  private _loadingText: Label | null = null;
  private _started = false;
  private _bootstrapped = false;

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
    UserData.load();
    AudioManager.init(this.node.addComponent(AudioSource) as AudioSource);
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
    } catch (e) {
      console.error('[Root] 资源加载失败:', e);
      this._applyProgress(0, '资源加载失败');
      if (this._loadingText) this._loadingText.string = '资源加载失败';
      LayerManager.toast('资源加载失败，请重启');
    }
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
    report(1, '加载完成');
    this._bootstrapped = true;
  }
}

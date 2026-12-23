// 加载层：绑定场景里的 UI/BundleLoading 节点（进度条 + 文案）
import { _decorator, Label, ProgressBar } from 'cc';
import { BaseComp } from '../ui/BaseComp';

const { ccclass } = _decorator;

@ccclass('LoadingLayer')
export class LoadingLayer extends BaseComp {
  static readonly NODE_PATH = 'UI/BundleLoading';

  private _progressBar: ProgressBar | null = null;
  private _text: Label | null = null;
  private _bound = false;

  onLoad(): void {
    this._ensureBound();
  }

  private _ensureBound(): void {
    if (this._bound || !this.node) return;
    this._bound = true;
    const barNode = this.node.getChildByName('ProgressBar');
    this._progressBar = barNode ? barNode.getComponent(ProgressBar) : null;
    const textNode = this.node.getChildByName('Text');
    this._text = textNode ? textNode.getComponent(Label) : null;
  }

  show(): void {
    if (this.node) this.node.active = true;
  }

  hide(): void {
    if (this.node) this.node.active = false;
  }

  setProgress(progress: number, text?: string): void {
    this._ensureBound();
    let p = typeof progress === 'number' && isFinite(progress) ? progress : 0;
    if (p < 0) p = 0;
    if (p > 1) p = 1;
    if (p === 0) p = 0; // 避免 -0
    if (this._progressBar) this._progressBar.progress = p;
    if (text !== undefined && this._text) this._text.string = text;
  }
}

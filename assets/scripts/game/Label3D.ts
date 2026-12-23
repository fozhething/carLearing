// 极简 3D 文本（车库剩余数量）：离屏 canvas 绘制文本 → Texture2D → 设置材质 mainTexture
import * as cc from 'cc';
import { _decorator, Color, Component, ImageAsset, MeshRenderer, Texture2D } from 'cc';

const { ccclass } = _decorator;

function toCss(color: Color): string {
  const r = Math.round(color.r);
  const g = Math.round(color.g);
  const b = Math.round(color.b);
  const a = typeof color.a === 'number' ? color.a / 255 : 1;
  return `rgba(${r},${g},${b},${a})`;
}

@ccclass('Label3D')
export class Label3D extends Component {
  private _string = '8';
  private _font = 'serif';
  private _fontSize = 50;
  private _color: Color = new Color(255, 255, 255, 255);
  private _lineHeight = 1;
  private _strokeWidth = 2;
  private _strokeColor: Color = new Color(0, 0, 0, 255);
  private _texture: Texture2D | null = null;

  get string(): string {
    return this._string;
  }
  set string(v: string) {
    this._string = v === null || v === undefined ? '' : String(v);
    this._refresh();
  }

  get font(): string {
    return this._font;
  }
  set font(v: string) {
    this._font = v || 'serif';
    this._refresh();
  }

  get fontSize(): number {
    return this._fontSize;
  }
  set fontSize(v: number) {
    this._fontSize = v > 0 ? v : 50;
    this._refresh();
  }

  get color(): Color {
    return this._color;
  }
  set color(v: Color) {
    if (v) this._color = v.clone ? v.clone() : v;
    this._refresh();
  }

  get lineHeight(): number {
    return this._lineHeight;
  }
  set lineHeight(v: number) {
    this._lineHeight = v > 0 ? v : 1;
    this._refresh();
  }

  get strokeWidth(): number {
    return this._strokeWidth;
  }
  set strokeWidth(v: number) {
    this._strokeWidth = v >= 0 ? v : 0;
    this._refresh();
  }

  get strokeColor(): Color {
    return this._strokeColor;
  }
  set strokeColor(v: Color) {
    if (v) this._strokeColor = v.clone ? v.clone() : v;
    this._refresh();
  }

  onLoad(): void {
    this._refresh();
  }

  private _refresh(): void {
    if (!this.node) return;
    const renderer = this.node.getComponent(MeshRenderer);
    if (!renderer) return;

    // 无 DOM / Canvas 环境（Node 无头测试）安全降级：只保存文本状态
    const doc: any = (globalThis as any).document;
    if (!doc || typeof doc.createElement !== 'function') return;

    try {
      const canvas: any = doc.createElement('canvas');
      if (!canvas || typeof canvas.getContext !== 'function') return;
      const ctx: any = canvas.getContext('2d');
      if (!ctx) return;

      const text = this._string;
      const fontSize = this._fontSize;
      const font = `${fontSize}px ${this._font}`;
      ctx.font = font;
      let textWidth = fontSize * Math.max(1, text.length);
      if (typeof ctx.measureText === 'function') {
        const metrics = ctx.measureText(text);
        if (metrics && typeof metrics.width === 'number' && metrics.width > 0) textWidth = metrics.width;
      }
      const pad = Math.max(0, this._strokeWidth) * 2;
      canvas.width = Math.max(1, Math.ceil(textWidth + pad * 2));
      canvas.height = Math.max(1, Math.ceil(fontSize * this._lineHeight + pad * 2));

      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, canvas.width, canvas.height);

      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      if (this._strokeWidth > 0 && typeof ctx.strokeText === 'function') {
        ctx.lineWidth = this._strokeWidth;
        ctx.strokeStyle = toCss(this._strokeColor);
        ctx.strokeText(text, cx, cy);
      }
      if (typeof ctx.fillText === 'function') {
        ctx.fillStyle = toCss(this._color);
        ctx.fillText(text, cx, cy);
      }

      const image = new ImageAsset(canvas);
      const texture = new Texture2D();
      (texture as any).image = image;
      this._texture = texture;

      const mat = renderer.getMaterialInstance(0);
      if (mat && typeof mat.setProperty === 'function') {
        mat.setProperty('mainTexture', texture);
      }

      // 若引擎提供 MeshUtils，则构建一个与文字比例匹配的 quad（缺失时降级仅贴纹理）
      const utils: any = (cc as any).utils;
      const MeshUtils = utils && utils.MeshUtils;
      if (MeshUtils && typeof MeshUtils.createMesh === 'function') {
        const w = canvas.width / fontWeightBase(fontSize);
        const h = canvas.height / fontWeightBase(fontSize);
        const positions = [-w / 2, -h / 2, 0, w / 2, -h / 2, 0, w / 2, h / 2, 0, -w / 2, h / 2, 0];
        const uvs = [0, 1, 1, 1, 1, 0, 0, 0];
        const indices = [0, 1, 2, 0, 2, 3];
        const mesh = MeshUtils.createMesh({
          positions,
          uvs,
          indices,
          minPos: { x: -w / 2, y: -h / 2, z: 0 },
          maxPos: { x: w / 2, y: h / 2, z: 0 },
        });
        const model = renderer as any;
        if (mesh && model && typeof model.setSharedMaterial === 'function') {
          model.mesh = mesh;
        }
      }
    } catch (e) {
      console.warn('[Label3D] 绘制文本失败:', e);
    }
  }
}

function fontWeightBase(fontSize: number): number {
  return fontSize > 0 ? fontSize : 50;
}

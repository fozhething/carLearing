// 乘客角色表现组件：材质换色、待机/行走/坐下动画、显隐
import { _decorator, Animation, Component, Material, MeshRenderer, SkeletalAnimation, SkinnedMeshRenderer } from 'cc';
import { AssetsManager } from '../core/AssetsManager';
import { CAR_COLORS, CarColor } from './GameTypes';

const { ccclass } = _decorator;

const IDLE_ANIMS = ['Idle', 'SadIdle', 'HappyIdle', 'HappyIdle1'];
const SIT_ANIMS = ['SitLaughing', 'SitTalking'];
const WALK_ANIM = 'Run';
const CHAR_BUNDLE = 'CarColorsCharacter';

type RoleStatus = '' | 'idle' | 'walk' | 'sit';

@ccclass('RoleView')
export class RoleView extends Component {
  private static _materials = new Map<string, Material>();

  private _color: CarColor | null = null;
  private _status: RoleStatus = '';

  /** 8 个颜色材质是否都已缓存 */
  static hasAllMaterials(): boolean {
    for (let i = 0; i < CAR_COLORS.length; i++) {
      if (!RoleView._materials.has(CAR_COLORS[i])) return false;
    }
    return true;
  }

  /** 预加载 8 个角色颜色材质并缓存（Root 启动/BoardView 建关时调用） */
  static async preloadMaterials(): Promise<void> {
    if (RoleView.hasAllMaterials()) return;
    const tasks: Array<Promise<void>> = [];
    for (let i = 0; i < CAR_COLORS.length; i++) {
      const color = CAR_COLORS[i];
      if (RoleView._materials.has(color)) continue;
      tasks.push(
        AssetsManager.loadMaterial(CHAR_BUNDLE, `materials/${color.toLowerCase()}`)
          .then((mat) => {
            RoleView._materials.set(color, mat);
          })
          .catch((e) => {
            console.warn('[RoleView] 加载角色材质失败:', color, e);
          })
      );
    }
    await Promise.all(tasks);
  }

  static getMaterial(color: CarColor): Material | null {
    return RoleView._materials.get(color) || null;
  }

  static resetForTest(): void {
    RoleView._materials.clear();
  }

  get color(): CarColor | null {
    return this._color;
  }

  get status(): string {
    return this._status;
  }

  init(color: CarColor): void {
    this._status = '';
    this.setColor(color);
    this.playIdle();
    this.setActive(false);
  }

  setActive(active: boolean): void {
    if (this.node) this.node.active = !!active;
  }

  setColor(color: CarColor): void {
    this._color = color;
    const cached = RoleView._materials.get(color);
    if (cached) {
      this._applyMaterial(cached);
      return;
    }
    // 未预加载时异步补载，仍保持颜色最新时再应用
    AssetsManager.loadMaterial(CHAR_BUNDLE, `materials/${color.toLowerCase()}`)
      .then((mat) => {
        RoleView._materials.set(color, mat);
        if (this._color === color && this.node && this.node.isValid) this._applyMaterial(mat);
      })
      .catch((e) => {
        console.warn('[RoleView] 加载角色材质失败:', color, e);
      });
  }

  private _applyMaterial(mat: Material): void {
    if (!this.node) return;
    const body = this.node.getChildByName('Character_Man');
    if (!body) return;
    const renderer: MeshRenderer | null =
      (body.getComponent(SkinnedMeshRenderer) as MeshRenderer | null) || body.getComponent(MeshRenderer);
    if (renderer && typeof renderer.setSharedMaterial === 'function') {
      renderer.setSharedMaterial(mat, 0);
    }
  }

  private _anim(): Animation | null {
    if (!this.node) return null;
    return this.node.getComponent(SkeletalAnimation) || this.node.getComponent(Animation);
  }

  playIdle(): void {
    if (this._status === 'idle') return;
    const anim = this._anim();
    if (!anim) return;
    const name = IDLE_ANIMS[Math.floor(Math.random() * IDLE_ANIMS.length) % IDLE_ANIMS.length];
    anim.play(name);
    this._status = 'idle';
  }

  playWalk(): void {
    if (this._status === 'walk') return;
    const anim = this._anim();
    if (!anim) return;
    anim.play(WALK_ANIM);
    this._status = 'walk';
  }

  playSit(): void {
    if (this._status === 'sit') return;
    const anim = this._anim();
    if (!anim) return;
    const name = SIT_ANIMS[Math.floor(Math.random() * SIT_ANIMS.length) % SIT_ANIMS.length];
    anim.play(name);
    this._status = 'sit';
  }

  setSit(): void {
    if (this.node) this.node.setRotationFromEuler(0, 0, 0);
  }
}

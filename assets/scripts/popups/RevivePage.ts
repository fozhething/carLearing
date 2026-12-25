// 复活弹窗：看广告复活；关闭则进入失败弹窗
import { _decorator } from 'cc';
import { UserData } from '../core/UserData';
import { GamePage } from '../layers/GamePage';
import { Analytics } from '../platform/Analytics';
import { PlatformManager } from '../platform/PlatformManager';
import { BaseComp } from '../ui/BaseComp';
import { LayerManager } from '../ui/LayerManager';
import { UIID } from '../ui/GameUIConfig';

const { ccclass } = _decorator;

@ccclass('RevivePage')
export class RevivePage extends BaseComp {
  private _levelId = 0;

  onAdded(params?: { levelId?: number }): void {
    this._levelId = params && typeof params.levelId === 'number' ? params.levelId : 0;
    this.bindClick('btn_bg2', this.reviveClick);
    this.bindClick('btn_close', this.closeClick);
  }

  private reviveClick(): void {
    Analytics.trackAdClick('revive');
    const gp = GamePage.current;
    PlatformManager.instance.showVideoAd(
      () => {
        if (!this.node || !this.node.isValid) return;
        if (!gp || !gp.isValid || GamePage.current !== gp) return;
        const ok = gp.reviveFromFail();
        Analytics.trackReviveResult(ok);
        if (ok) {
          this.closeSelf();
        }
      },
      () => {
        if (!this.node || !this.node.isValid) return;
        this.toast('视频播放未完成！');
      },
      { scene: 'revive' }
    );
  }

  private closeClick(): void {
    const levelId = (GamePage.current && GamePage.current.getLevelId()) || this._levelId || UserData.data.level;
    this.closeSelf();
    LayerManager.open(UIID.FailPage, { levelId });
  }
}

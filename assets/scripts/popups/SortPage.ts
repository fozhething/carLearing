// 排序道具弹窗：看广告后重排乘客队列
import { _decorator } from 'cc';
import { AudioManager } from '../core/AudioManager';
import { GamePage } from '../layers/GamePage';
import { Analytics } from '../platform/Analytics';
import { PlatformManager } from '../platform/PlatformManager';
import { BaseComp } from '../ui/BaseComp';

const { ccclass } = _decorator;

@ccclass('SortPage')
export class SortPage extends BaseComp {
  onAdded(): void {
    this.bindClick('btn_bg2', this.useClick);
    this.bindClick('btn_close', this.closeClick);
  }

  private useClick(): void {
    AudioManager.playOneShot('button_ok');
    Analytics.trackAdClick('sort');
    const gp = GamePage.current;
    PlatformManager.instance.showVideoAd(
      () => {
        if (!this.node || !this.node.isValid) return;
        if (gp && (!gp.isValid || GamePage.current !== gp)) return;
        if (gp) {
          gp.applySortRoles();
          Analytics.trackItemUse('sort');
        }
        this.closeSelf();
      },
      () => {
        if (!this.node || !this.node.isValid) return;
        this.toast('视频播放未完成！');
      },
      { scene: 'sort' }
    );
  }

  private closeClick(): void {
    AudioManager.playOneShot('button_ok');
    this.closeSelf();
    if (GamePage.current) GamePage.current.setPaused(false);
  }
}

// 直升机（VIP 车位）道具弹窗：看广告后进入“点击选择 VIP 汽车”状态
import { _decorator } from 'cc';
import { AudioManager } from '../core/AudioManager';
import { GamePage } from '../layers/GamePage';
import { Analytics } from '../platform/Analytics';
import { PlatformManager } from '../platform/PlatformManager';
import { BaseComp } from '../ui/BaseComp';

const { ccclass } = _decorator;

@ccclass('VipPage')
export class VipPage extends BaseComp {
  onAdded(): void {
    this.bindClick('btn_bg2', this.useClick);
    this.bindClick('btn_close', this.closeClick);
  }

  private useClick(): void {
    AudioManager.playOneShot('button_ok');
    Analytics.trackAdClick('vip');
    const gp = GamePage.current;
    PlatformManager.instance.showVideoAd(
      () => {
        if (!this.node || !this.node.isValid) return;
        if (gp && (!gp.isValid || GamePage.current !== gp)) return;
        this.closeSelf();
        if (gp) {
          gp.beginChooseVipTarget();
          Analytics.trackItemUse('vip');
        }
      },
      () => {
        if (!this.node || !this.node.isValid) return;
        this.toast('视频播放未完成！');
      },
      { scene: 'vip' }
    );
  }

  private closeClick(): void {
    AudioManager.playOneShot('button_ok');
    this.closeSelf();
    if (GamePage.current) GamePage.current.setPaused(false);
  }
}

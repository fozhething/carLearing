// 直升机（VIP 车位）道具弹窗：看广告后进入“点击选择 VIP 汽车”状态
import { _decorator } from 'cc';
import { AudioManager } from '../core/AudioManager';
import { GamePage } from '../layers/GamePage';
import { AnalyticsMock } from '../platform/AnalyticsMock';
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
    AnalyticsMock.trackAdClick('vip');
    PlatformManager.instance.showVideoAd(
      () => {
        this.closeSelf();
        const gp = GamePage.current;
        if (gp) gp.beginChooseVipTarget();
      },
      () => {
        this.toast('视频播放未完成！');
      }
    );
  }

  private closeClick(): void {
    AudioManager.playOneShot('button_ok');
    this.closeSelf();
    if (GamePage.current) GamePage.current.setPaused(false);
  }
}

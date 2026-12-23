// 首页：开始游戏 / 设置入口
import { _decorator } from 'cc';
import { AudioManager } from '../core/AudioManager';
import { UserData } from '../core/UserData';
import { BaseComp } from '../ui/BaseComp';
import { LayerManager } from '../ui/LayerManager';
import { UIID } from '../ui/GameUIConfig';

const { ccclass } = _decorator;

@ccclass('HomePage')
export class HomePage extends BaseComp {
  onAdded(): void {
    this.bindClick('Button', this.startGame);
    this.bindClick('btn_setting', this.settingClick);
  }

  private async startGame(): Promise<void> {
    AudioManager.playOneShot('button_ok');
    await LayerManager.open(UIID.GamePage, { level: UserData.data.level });
    // GamePage 因关卡配置不存在而自行关闭时，HomePage 保持可见
    if (LayerManager.isOpen(UIID.GamePage)) {
      this.closeSelf();
    }
  }

  private settingClick(): void {
    AudioManager.playOneShot('button_ok');
    LayerManager.open(UIID.SettingPage, { fromGame: false });
  }
}

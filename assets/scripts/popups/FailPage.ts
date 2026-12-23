// 失败弹窗：重玩 / 返回首页
import { _decorator } from 'cc';
import { AudioManager } from '../core/AudioManager';
import { GamePage } from '../layers/GamePage';
import { BaseComp } from '../ui/BaseComp';
import { LayerManager } from '../ui/LayerManager';
import { UIID } from '../ui/GameUIConfig';

const { ccclass } = _decorator;

@ccclass('FailPage')
export class FailPage extends BaseComp {
  private _levelId = 0;

  onAdded(params?: { levelId?: number }): void {
    this._levelId = params && typeof params.levelId === 'number' ? params.levelId : 0;
    this.bindClick('btn_bg1', this.homeClick);
    this.bindClick('btn_bg2', this.replayClick);
  }

  private homeClick(): void {
    AudioManager.playOneShot('button_ok');
    this.closeSelf();
    LayerManager.close(UIID.GamePage);
    LayerManager.open(UIID.HomePage);
  }

  private async replayClick(): Promise<void> {
    AudioManager.playOneShot('button_ok');
    this.closeSelf();
    const gp = GamePage.current;
    if (gp && gp.isValid) {
      await gp.restartLevel();
    } else {
      LayerManager.close(UIID.GamePage);
      LayerManager.open(UIID.HomePage);
    }
  }
}

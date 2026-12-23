// 设置弹窗：音乐 / 音效开关、继续（确定）、局内重开
import { _decorator, Color, Sprite } from 'cc';
import { AudioManager } from '../core/AudioManager';
import { GamePage } from '../layers/GamePage';
import { BaseComp } from '../ui/BaseComp';

const { ccclass } = _decorator;

const COLOR_ON = { r: 34, g: 197, b: 94, a: 255 };
const COLOR_OFF = { r: 115, g: 120, b: 136, a: 255 };

@ccclass('SettingPage')
export class SettingPage extends BaseComp {
  private _fromGame = false;

  onAdded(opts?: { fromGame?: boolean }): void {
    this._fromGame = !!(opts && opts.fromGame);

    const restart = this.getNode('panel/btn_restart');
    if (restart) restart.active = this._fromGame;
    this.setLabel('panel/btn_continue/Label', this._fromGame ? '继续游戏' : '确定');

    this.bindClick('panel/btn_close', this.closeClick);
    this.bindClick('panel/btn_continue', this.closeClick);
    this.bindClick('panel/row_bgm/btn_bgm', this.bgmClick);
    this.bindClick('panel/row_sfx/btn_sfx', this.sfxClick);
    this.bindClick('panel/btn_restart', this.restartClick);

    this._refreshToggles();
  }

  private _refreshToggles(): void {
    this._refreshToggle('panel/row_bgm/btn_bgm', AudioManager.getBgmOn());
    this._refreshToggle('panel/row_sfx/btn_sfx', AudioManager.getSfxOn());
  }

  private _refreshToggle(btnPath: string, on: boolean): void {
    this.setLabel(btnPath + '/Label', on ? '已开启' : '已关闭');
    const btn = this.getNode(btnPath);
    const sprite = btn ? btn.getComponent(Sprite) : null;
    if (sprite) {
      const c = on ? COLOR_ON : COLOR_OFF;
      sprite.color = new Color(c.r, c.g, c.b, c.a);
    }
  }

  private closeClick(): void {
    AudioManager.playOneShot('button_ok');
    const fromGame = this._fromGame;
    this.closeSelf();
    if (fromGame && GamePage.current) GamePage.current.setPaused(false);
  }

  private bgmClick(): void {
    const on = AudioManager.toggleBgmOn();
    this._refreshToggles();
    this.toast(on ? '背景音乐已开启' : '背景音乐已关闭');
  }

  private sfxClick(): void {
    const on = AudioManager.toggleSfxOn();
    if (on) AudioManager.playOneShot('button_ok');
    this._refreshToggles();
    this.toast(on ? '游戏音效已开启' : '游戏音效已关闭');
  }

  private restartClick(): void {
    AudioManager.playOneShot('button_ok');
    const fromGame = this._fromGame;
    this.closeSelf();
    if (fromGame && GamePage.current) void GamePage.current.restartLevel();
  }
}

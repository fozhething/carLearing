// 音频单例：BGM 循环播放 + 一次性音效，受 UserData 的 bgmOn / sfxOn 控制
import { AudioClip, AudioSource } from 'cc';
import { AssetsManager } from './AssetsManager';
import { UserData } from './UserData';

const AUDIO_BUNDLE = 'Audio';

export class AudioManager {
  private static _source: AudioSource | null = null;
  private static _clips = new Map<string, AudioClip>();
  private static _currentBgm: string | null = null;
  /** 是否因设置关闭而暂停了当前 BGM，用于开启时恢复 play 而不是重播新曲 */
  private static _bgmPausedBySetting = false;
  /** 是否因切后台/系统音频打断而暂停了 BGM，回前台时恢复 */
  private static _bgmPausedByBackground = false;

  static init(source: AudioSource | null): void {
    AudioManager._source = source;
    if (source) {
      source.loop = true;
      source.playOnAwake = false;
    }
  }

  /** 从 Audio bundle 预加载音频。names 可传数组（逻辑名=路径）或 { 逻辑名: 路径 } */
  static async loadClips(names: string[] | Record<string, string>): Promise<void> {
    const record = names && !Array.isArray(names) ? (names as Record<string, string>) : {};
    const entries: Array<[string, string]> = Array.isArray(names)
      ? names.map((n) => [n, n] as [string, string])
      : Object.keys(record).map((k) => [k, typeof record[k] === 'string' ? record[k] : k] as [string, string]);
    await Promise.all(
      entries.map(async ([key, path]) => {
        if (AudioManager._clips.has(key)) return;
        try {
          const clip = await AssetsManager.loadAudioClip(AUDIO_BUNDLE, path);
          AudioManager._clips.set(key, clip);
        } catch (e) {
          console.warn('[AudioManager] 加载音频失败:', key, e);
        }
      })
    );
  }

  static getClip(name: string): AudioClip | null {
    return AudioManager._clips.get(name) || null;
  }

  static playBgm(name: string): void {
    AudioManager._currentBgm = name;
    const clip = AudioManager._clips.get(name);
    if (!clip) {
      // 未预加载时异步补载一次
      AudioManager.loadClips([name]).then(() => {
        if (AudioManager._currentBgm === name) AudioManager._startBgm(name);
      });
      return;
    }
    AudioManager._startBgm(name);
  }

  private static _startBgm(name: string): void {
    const clip = AudioManager._clips.get(name);
    const src = AudioManager._source;
    if (!clip) return;
    if (!UserData.data.bgmOn) {
      if (src) src.clip = clip;
      AudioManager._bgmPausedBySetting = true;
      return;
    }
    if (!src) return;
    src.clip = clip;
    src.loop = true;
    src.play();
    AudioManager._bgmPausedBySetting = false;
  }

  /** 切后台/系统音频打断：暂停 BGM（平台不会替我们暂停，需要自己处理） */
  static onAppHide(): void {
    if (AudioManager._bgmPausedByBackground) return;
    const src = AudioManager._source;
    if (!src || !AudioManager._currentBgm) return;
    if (!UserData.data.bgmOn || AudioManager._bgmPausedBySetting) return;
    src.pause();
    AudioManager._bgmPausedByBackground = true;
  }

  /** 回前台/音频打断结束：恢复此前因切后台暂停的 BGM */
  static onAppShow(): void {
    if (!AudioManager._bgmPausedByBackground) return;
    AudioManager._bgmPausedByBackground = false;
    const src = AudioManager._source;
    if (!src || !UserData.data.bgmOn) return;
    const clip = AudioManager._currentBgm ? AudioManager._clips.get(AudioManager._currentBgm) : null;
    if (clip) src.clip = clip;
    src.loop = true;
    src.play();
  }

  static getBgmOn(): boolean {
    return UserData.data.bgmOn;
  }

  static toggleBgmOn(): boolean {
    const next = !UserData.data.bgmOn;
    UserData.setBgmOn(next);
    const src = AudioManager._source;
    if (next) {
      // 仅恢复被设置暂停的当前曲目，不重新从头播放/换曲
      if (src && AudioManager._currentBgm && AudioManager._bgmPausedBySetting) {
        const clip = AudioManager._clips.get(AudioManager._currentBgm);
        if (clip) src.clip = clip;
        src.loop = true;
        src.play();
        AudioManager._bgmPausedBySetting = false;
      }
    } else {
      if (src && AudioManager._currentBgm) {
        src.pause();
        AudioManager._bgmPausedBySetting = true;
      }
    }
    return next;
  }

  static getSfxOn(): boolean {
    return UserData.data.sfxOn;
  }

  static toggleSfxOn(): boolean {
    const next = !UserData.data.sfxOn;
    UserData.setSfxOn(next);
    return next;
  }

  static playOneShot(name: string, volume = 1): boolean {
    if (!UserData.data.sfxOn) return false;
    const clip = AudioManager._clips.get(name);
    if (!clip) {
      console.warn('[AudioManager] 音效未加载:', name);
      return false;
    }
    if (AudioManager._source) {
      AudioManager._source.playOneShot(clip, volume);
    }
    return true;
  }

  /** 测试用：清空状态 */
  static resetForTest(): void {
    AudioManager._source = null;
    AudioManager._clips.clear();
    AudioManager._currentBgm = null;
    AudioManager._bgmPausedBySetting = false;
    AudioManager._bgmPausedByBackground = false;
  }
}

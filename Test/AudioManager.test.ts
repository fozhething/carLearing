// AudioManager：BGM 开关持久化与暂停/恢复、音效开关过滤
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as cc from 'cc';
import { AudioManager } from '../assets/scripts/core/AudioManager';
import { UserData } from '../assets/scripts/core/UserData';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { resetMock, installDefaultBundleLoader, flushPromises } from './helpers';

let origWarn: any;
let source: any;

beforeEach(() => {
  resetMock();
  installDefaultBundleLoader();
  UserData.resetForTest();
  UserData.load();
  AudioManager.resetForTest();
  origWarn = console.warn;
  source = new (cc as any).Node('Audio').addComponent((cc as any).AudioSource);
  AudioManager.init(source);
});

afterEach(() => {
  console.warn = origWarn;
});

test('init 配置 AudioSource：loop=true、playOnAwake=false', () => {
  assert.equal(source.loop, true);
  assert.equal(source.playOnAwake, false);
});

test('loadClips 从 Audio bundle 预加载，支持数组与对象两种写法', async () => {
  await AudioManager.loadClips(['bgm', 'button_ok']);
  assert.ok(AudioManager.getClip('bgm') instanceof (cc as any).AudioClip);
  assert.ok(AudioManager.getClip('button_ok') instanceof (cc as any).AudioClip);

  AudioManager.resetForTest();
  AudioManager.init(source);
  await AudioManager.loadClips({ bgm: 'bgm' });
  assert.ok(AudioManager.getClip('bgm'));
  assert.equal(AudioManager.getClip('button_ok'), null);
});

test('playBgm 设置 clip 并循环播放', async () => {
  await AudioManager.loadClips(['bgm']);
  AudioManager.playBgm('bgm');
  assert.equal(source.clip, AudioManager.getClip('bgm'));
  assert.equal(source.loop, true);
  assert.equal(source.playCalls, 1);
});

test('toggleBgmOn 关闭时 pause 并持久化，开启时恢复 play（不重播、不重新加载）', async () => {
  await AudioManager.loadClips(['bgm']);
  AudioManager.playBgm('bgm');
  assert.equal(source.playCalls, 1);

  assert.equal(AudioManager.getBgmOn(), true);
  assert.equal(AudioManager.toggleBgmOn(), false);
  assert.equal(UserData.data.bgmOn, false);
  assert.equal(source.pauseCalls, 1);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).bgmOn, false);

  assert.equal(AudioManager.toggleBgmOn(), true);
  assert.equal(UserData.data.bgmOn, true);
  assert.equal(source.playCalls, 2, '恢复播放只应再调用一次 play');
  assert.equal(source.pauseCalls, 1);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).bgmOn, true);
});

test('onAppHide/onAppShow：切后台暂停 BGM，回前台恢复播放', async () => {
  await AudioManager.loadClips(['bgm']);
  AudioManager.playBgm('bgm');
  assert.equal(source.playCalls, 1);

  AudioManager.onAppHide();
  assert.equal(source.pauseCalls, 1);
  assert.equal(source.playing, false);

  AudioManager.onAppShow();
  assert.equal(source.playCalls, 2);
  assert.equal(source.playing, true);
});

test('onAppHide/onAppShow：BGM 关闭时切后台不再暂停，回前台也不播放', async () => {
  await AudioManager.loadClips(['bgm']);
  UserData.setBgmOn(false);
  AudioManager.playBgm('bgm');
  assert.equal(source.playCalls, 0);

  AudioManager.onAppHide();
  assert.equal(source.pauseCalls, 0);
  AudioManager.onAppShow();
  assert.equal(source.playCalls, 0);
  assert.equal(viewBgmPausedFlag(), false);
});

function viewBgmPausedFlag(): boolean {
  return (AudioManager as any)._bgmPausedByBackground === true;
}

test('BGM 关闭状态下 playBgm 不播放；开启后恢复播放一次', async () => {
  await AudioManager.loadClips(['bgm']);
  UserData.setBgmOn(false);
  AudioManager.playBgm('bgm');
  assert.equal(source.playCalls, 0);
  assert.equal(source.clip, AudioManager.getClip('bgm'));

  AudioManager.toggleBgmOn();
  assert.equal(source.playCalls, 1);
  assert.equal(source.playing, true);
});

test('BGM 关闭时再切换曲目也只记录不播放', async () => {
  await AudioManager.loadClips(['bgm', 'button_ok']);
  UserData.setBgmOn(false);
  AudioManager.playBgm('bgm');
  AudioManager.playBgm('button_ok');
  assert.equal(source.playCalls, 0);
  AudioManager.toggleBgmOn();
  assert.equal(source.playCalls, 1);
  assert.equal(source.clip, AudioManager.getClip('button_ok'));
});

test('playOneShot 在音效开启时播放并传递音量', async () => {
  await AudioManager.loadClips(['bgm', 'button_ok']);
  assert.equal(AudioManager.playOneShot('button_ok'), true);
  assert.equal(AudioManager.playOneShot('bgm', 0.45), true);
  assert.equal(source.oneShotCalls.length, 2);
  assert.equal(source.oneShotCalls[0].clip, AudioManager.getClip('button_ok'));
  assert.equal(source.oneShotCalls[0].volume, 1);
  assert.equal(source.oneShotCalls[1].volume, 0.45);
});

test('音效关闭时 playOneShot 被过滤；toggleSfxOn 写入存档', async () => {
  await AudioManager.loadClips(['button_ok']);
  UserData.setSfxOn(false);
  assert.equal(AudioManager.playOneShot('button_ok'), false);
  assert.equal(source.oneShotCalls.length, 0);

  assert.equal(AudioManager.getSfxOn(), false);
  assert.equal(AudioManager.toggleSfxOn(), true);
  assert.equal(UserData.data.sfxOn, true);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).sfxOn, true);
  assert.equal(AudioManager.playOneShot('button_ok'), true);
  assert.equal(source.oneShotCalls.length, 1);

  assert.equal(AudioManager.toggleSfxOn(), false);
  assert.equal(UserData.data.sfxOn, false);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).sfxOn, false);
});

test('未加载的音效 warn 并返回 false，不抛异常', async () => {
  const warns: any[] = [];
  console.warn = (...args: any[]) => warns.push(args);
  assert.equal(AudioManager.playOneShot('not-loaded'), false);
  assert.equal(source.oneShotCalls.length, 0);
  assert.ok(warns.length >= 1);

  await AudioManager.loadClips(['not-loaded']);
  assert.equal(AudioManager.playOneShot('not-loaded'), false);
});

test('playBgm 未预加载时会异步补载后播放', async () => {
  AudioManager.playBgm('bgm');
  await flushPromises();
  await flushPromises();
  assert.ok(AudioManager.getClip('bgm'), '应异步加载到 bgm');
  assert.equal(source.playCalls, 1);
  assert.equal(source.clip, AudioManager.getClip('bgm'));
});

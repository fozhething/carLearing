// UserData：默认值、存档读写、进度推进、设置变更、旧存档迁移
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sys } from 'cc';
import { UserData } from '../assets/scripts/core/UserData';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { EventManager } from '../assets/scripts/core/EventManager';
import { GameEvent } from '../assets/scripts/core/GameEvents';
import { resetMock } from './helpers';

let origWarn: any;

beforeEach(() => {
  resetMock();
  UserData.resetForTest();
  EventManager.clear();
  origWarn = console.warn;
  delete (globalThis as any).wx;
});

afterEach(() => {
  console.warn = origWarn;
  delete (globalThis as any).wx;
});

test('首次加载使用默认存档：level=1、bgm/sfx/vibrate 全开', () => {
  const data = UserData.load();
  assert.deepEqual(data, { level: 1, bgmOn: true, sfxOn: true, vibrate: true });
  assert.equal(UserData.data.level, 1);
  assert.equal(UserData.isLoaded, true);
});

test('save 写入 carcolors_save_v1，重新 load 可恢复', () => {
  UserData.load();
  UserData.completeLevel(3);
  assert.equal(UserData.data.level, 4);
  const raw = (sys as any).localStorage.getItem('carcolors_save_v1');
  assert.ok(raw, '应写入存储');
  assert.equal(JSON.parse(raw!).level, 4);

  UserData.resetForTest();
  assert.equal(UserData.isLoaded, false);
  const loaded = UserData.load();
  assert.equal(loaded.level, 4);
  assert.equal(loaded.bgmOn, true);
});

test('completeLevel 进度只增不减，并在推进时 emit LEVEL_PROGRESS_CHANGED', () => {
  UserData.load();
  const events: any[] = [];
  EventManager.on(GameEvent.LEVEL_PROGRESS_CHANGED, (p: any) => events.push(p));

  UserData.completeLevel(1);
  assert.equal(UserData.data.level, 2);
  assert.deepEqual(events[events.length - 1], { level: 2 });

  // 低关卡通关不会回退进度
  UserData.completeLevel(1);
  assert.equal(UserData.data.level, 2);
  assert.equal(events[events.length - 1].level, 2);

  UserData.completeLevel(2);
  assert.equal(UserData.data.level, 3);
  assert.deepEqual(events[events.length - 1], { level: 3 });

  UserData.completeLevel(5);
  assert.equal(UserData.data.level, 6);
});

test('第 100 关通关后 level 变为 101（允许溢出到 MAX_LEVEL+1）', () => {
  UserData.load();
  UserData.completeLevel(100);
  assert.equal(UserData.data.level, 101);
});

test('setBgmOn / setSfxOn / setVibrate 写盘并 emit SETTING_CHANGED', () => {
  UserData.load();
  const events: any[] = [];
  EventManager.on(GameEvent.SETTING_CHANGED, (p: any) => events.push(p));

  UserData.setBgmOn(false);
  assert.equal(UserData.data.bgmOn, false);
  assert.deepEqual(events[events.length - 1], { bgmOn: false });

  UserData.setSfxOn(false);
  assert.equal(UserData.data.sfxOn, false);
  assert.deepEqual(events[events.length - 1], { sfxOn: false });

  UserData.setVibrate(false);
  assert.equal(UserData.data.vibrate, false);
  assert.deepEqual(events[events.length - 1], { vibrate: false });
  assert.equal(events.length, 3);

  UserData.resetForTest();
  const reloaded = UserData.load();
  assert.equal(reloaded.bgmOn, false);
  assert.equal(reloaded.sfxOn, false);
  assert.equal(reloaded.vibrate, false);
});

test('存档损坏时 warn 并回退默认值', () => {
  (sys as any).localStorage.setItem('carcolors_save_v1', '{broken json');
  const warns: any[] = [];
  console.warn = (...args: any[]) => warns.push(args);
  const data = UserData.load();
  assert.deepEqual(data, { level: 1, bgmOn: true, sfxOn: true, vibrate: true });
  assert.ok(warns.length >= 1);
});

test('部分字段缺失/类型的存档与默认值合并并做边界钳制', () => {
  (sys as any).localStorage.setItem('carcolors_save_v1', JSON.stringify({ level: 7 }));
  let data = UserData.load();
  assert.deepEqual(data, { level: 7, bgmOn: true, sfxOn: true, vibrate: true });

  UserData.resetForTest();
  (sys as any).localStorage.setItem('carcolors_save_v1', JSON.stringify({ level: -5, bgmOn: 'yes' }));
  data = UserData.load();
  assert.equal(data.level, 1);
  assert.equal(data.bgmOn, true);

  UserData.resetForTest();
  (sys as any).localStorage.setItem('carcolors_save_v1', JSON.stringify({ level: 9999 }));
  data = UserData.load();
  assert.equal(data.level, 101);

  UserData.resetForTest();
  (sys as any).localStorage.setItem('carcolors_save_v1', JSON.stringify({ level: 'abc', sfxOn: false }));
  data = UserData.load();
  assert.equal(data.level, 1);
  assert.equal(data.sfxOn, false);
});

test('旧版 CarConfigData 存档首次迁移并写入新 key', () => {
  (sys as any).localStorage.setItem(
    'CarConfigData',
    JSON.stringify({ CarGameSaveData: { level: 9 }, bgmconfig: false, sfxconfig: false, vibrate: false })
  );
  const data = UserData.load();
  assert.deepEqual(data, { level: 9, bgmOn: false, sfxOn: false, vibrate: false });
  const migrated = (sys as any).localStorage.getItem('carcolors_save_v1');
  assert.ok(migrated, '迁移后应写入新存档');
  assert.equal(JSON.parse(migrated!).level, 9);
  assert.equal(JSON.parse(migrated!).bgmOn, false);
});

test('旧存档损坏时忽略并回退默认值', () => {
  (sys as any).localStorage.setItem('CarConfigData', 'not-json');
  const data = UserData.load();
  assert.deepEqual(data, { level: 1, bgmOn: true, sfxOn: true, vibrate: true });
});

test('resetForTest 清空内存状态且不影响已写入的存储', () => {
  UserData.load();
  UserData.completeLevel(2);
  assert.equal(UserData.data.level, 3);
  UserData.resetForTest();
  assert.equal(UserData.isLoaded, false);
  assert.equal(StorageManager.getJSON<any>(StorageManager.SAVE_KEY, null).level, 3);
  // 未 load 时访问 data 会自动 load
  assert.equal(UserData.data.level, 3);
});

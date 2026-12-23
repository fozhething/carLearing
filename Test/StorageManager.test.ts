// StorageManager：localStorage / wx 优先级、前缀、JSON 解析回退
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sys } from 'cc';
import { StorageManager } from '../assets/scripts/core/StorageManager';
import { resetMock } from './helpers';

let origWarn: any;

beforeEach(() => {
  resetMock();
  origWarn = console.warn;
  delete (globalThis as any).wx;
});

afterEach(() => {
  console.warn = origWarn;
  delete (globalThis as any).wx;
});

test('默认使用 sys.localStorage，并自动加 carcolors_ 前缀', () => {
  StorageManager.setItem('foo', 'bar');
  assert.equal((sys as any).localStorage.getItem('carcolors_foo'), 'bar');
  assert.equal(StorageManager.getItem('foo'), 'bar');
  // 已带前缀的 key 不会重复添加前缀
  assert.equal(StorageManager.getItem('carcolors_foo'), 'bar');
  StorageManager.removeItem('foo');
  assert.equal((sys as any).localStorage.getItem('carcolors_foo'), null);
  assert.equal(StorageManager.getItem('foo'), null);
});

test('常量：PREFIX=carcolors_、SAVE_KEY=carcolors_save_v1', () => {
  assert.equal(StorageManager.PREFIX, 'carcolors_');
  assert.equal(StorageManager.SAVE_KEY, 'carcolors_save_v1');
});

test('getJSON / setJSON 正常读写', () => {
  StorageManager.setJSON('obj', { a: 1, list: [1, 2, 3] });
  assert.equal((sys as any).localStorage.getItem('carcolors_obj'), JSON.stringify({ a: 1, list: [1, 2, 3] }));
  assert.deepEqual(StorageManager.getJSON('obj', null), { a: 1, list: [1, 2, 3] });
  assert.equal(StorageManager.getJSON('missing', 'fallback'), 'fallback');
});

test('JSON 解析失败时 warn 并回退默认值', () => {
  StorageManager.setItem('broken', '{not valid json');
  const warns: any[] = [];
  console.warn = (...args: any[]) => warns.push(args);
  const got = StorageManager.getJSON('broken', { level: 1 });
  assert.deepEqual(got, { level: 1 });
  assert.ok(warns.length >= 1);
});

test('存在 wx 时优先使用 wx.setStorageSync / getStorageSync', () => {
  const store = new Map<string, any>();
  const wx = {
    setStorageSync(k: string, v: any) { store.set(k, v); },
    getStorageSync(k: string) { return store.has(k) ? store.get(k) : ''; },
    removeStorageSync(k: string) { store.delete(k); },
  };
  (globalThis as any).wx = wx;

  StorageManager.setItem('foo', 'from-wx');
  assert.equal(store.get('carcolors_foo'), 'from-wx');
  assert.equal((sys as any).localStorage.getItem('carcolors_foo'), null, '不应写入 localStorage');
  assert.equal(StorageManager.getItem('foo'), 'from-wx');

  // wx 中不存在返回 '' → 视为 null
  assert.equal(StorageManager.getItem('not-exist'), null);

  StorageManager.removeItem('foo');
  assert.equal(store.has('carcolors_foo'), false);

  StorageManager.setJSON('cfg', { ok: true });
  assert.equal(store.get('carcolors_cfg'), '{"ok":true}');
  assert.deepEqual(StorageManager.getJSON('cfg', null), { ok: true });
});

test('wx 返回对象时 getItem 序列化为字符串', () => {
  (globalThis as any).wx = {
    setStorageSync() {},
    getStorageSync() { return { a: 1 }; },
  };
  assert.equal(StorageManager.getItem('x'), '{"a":1}');
});

test('存储 API 抛异常时不崩溃（warn 并回退）', () => {
  const warns: any[] = [];
  console.warn = (...args: any[]) => warns.push(args);
  (globalThis as any).wx = {
    setStorageSync() { throw new Error('quota'); },
    getStorageSync() { throw new Error('denied'); },
    removeStorageSync() { throw new Error('denied'); },
  };
  assert.equal(StorageManager.getItem('x'), null);
  assert.doesNotThrow(() => StorageManager.setItem('x', 'v'));
  assert.doesNotThrow(() => StorageManager.removeItem('x'));
  assert.ok(warns.length >= 3);
});

test('getLegacyLocalItem 读取不带前缀的旧 key', () => {
  (sys as any).localStorage.setItem('CarConfigData', 'legacy');
  assert.equal(StorageManager.getLegacyLocalItem('CarConfigData'), 'legacy');
  assert.equal(StorageManager.getLegacyLocalItem('missing'), null);
});

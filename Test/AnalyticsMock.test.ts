// AnalyticsMock：埋点日志格式与封装方法
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AnalyticsMock } from '../assets/scripts/platform/AnalyticsMock';
import { captureLog } from './helpers';

let logCap: ReturnType<typeof captureLog>;

beforeEach(() => {
  logCap = captureLog();
});

afterEach(() => {
  logCap.restorer();
});

test('track 输出 [Analytics:Mock] + 事件名 + 结构化数据', () => {
  AnalyticsMock.track('custom_event', { a: 1, b: 'x' });
  assert.equal(logCap.lines.length, 1);
  assert.equal(logCap.lines[0], '[Analytics:Mock] custom_event {"a":1,"b":"x"}');
});

test('track 无数据时只输出事件名', () => {
  AnalyticsMock.track('plain_event');
  assert.equal(logCap.lines[0], '[Analytics:Mock] plain_event');
});

test('trackStartLevel 封装', () => {
  AnalyticsMock.trackStartLevel(3);
  assert.equal(logCap.lines.length, 1);
  assert.match(logCap.lines[0], /^\[Analytics:Mock\] level_start /);
  assert.equal(logCap.raw[0][1].level, 3);
});

test('trackFinishLevel 封装（win / fail）', () => {
  AnalyticsMock.trackFinishLevel(5, 'win');
  AnalyticsMock.trackFinishLevel(5, 'fail');
  assert.equal(logCap.lines.length, 2);
  assert.equal(logCap.raw[0][0], '[Analytics:Mock] level_finish');
  assert.deepEqual(logCap.raw[0][1], { level: 5, result: 'win' });
  assert.deepEqual(logCap.raw[1][1], { level: 5, result: 'fail' });
});

test('trackAdClick 封装', () => {
  AnalyticsMock.trackAdClick('refresh');
  assert.equal(logCap.lines.length, 1);
  assert.equal(logCap.lines[0], '[Analytics:Mock] ad_click {"scene":"refresh"}');
});

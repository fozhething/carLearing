// EventManager：on / once / off / targetOff / emit 快照语义
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventManager } from '../assets/scripts/core/EventManager';
import { GameEvent } from '../assets/scripts/core/GameEvents';

beforeEach(() => {
  EventManager.clear();
});

test('on + emit 透传参数并绑定 target 为 this', () => {
  const target = { name: 't1', got: null as any };
  const calls: any[] = [];
  EventManager.on('evt', function (this: any, a: number, b: string) {
    calls.push([this, a, b]);
  }, target);
  EventManager.emit('evt', 1, 'x');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], target);
  assert.deepEqual(calls[0].slice(1), [1, 'x']);
});

test('同一事件多个监听器按注册顺序调用；无监听器 emit 不报错', () => {
  const order: number[] = [];
  EventManager.on('e', () => order.push(1));
  EventManager.on('e', () => order.push(2));
  EventManager.on('e', () => order.push(3));
  EventManager.emit('e');
  assert.deepEqual(order, [1, 2, 3]);
  assert.doesNotThrow(() => EventManager.emit('not-exist', 1, 2));
});

test('once 只触发一次，且在调用前已移除（重入 emit 不会二次触发）', () => {
  let count = 0;
  EventManager.once('e', () => {
    count++;
    if (count === 1) EventManager.emit('e');
  });
  EventManager.emit('e');
  assert.equal(count, 1);
  EventManager.emit('e');
  assert.equal(count, 1);
  assert.equal(EventManager.hasListener('e'), false);
});

test('off 精确移除指定回调（可按 target 过滤），不影响其它监听', () => {
  const calls: string[] = [];
  const t1 = { n: 1 };
  const t2 = { n: 2 };
  const cb1 = () => calls.push('cb1');
  const cb2 = () => calls.push('cb2');
  EventManager.on('e', cb1, t1);
  EventManager.on('e', cb2, t2);
  EventManager.off('e', cb1);
  EventManager.emit('e');
  assert.deepEqual(calls, ['cb2']);

  calls.length = 0;
  EventManager.off('e', cb2, t1); // target 不匹配，不移除
  EventManager.emit('e');
  assert.deepEqual(calls, ['cb2']);

  calls.length = 0;
  EventManager.off('e', cb2, t2);
  EventManager.emit('e');
  assert.deepEqual(calls, []);
  assert.equal(EventManager.hasListener('e'), false);
});

test('targetOff 移除某 target 的全部事件监听，保留其它 target', () => {
  const calls: string[] = [];
  const t1 = { n: 1 };
  const t2 = { n: 2 };
  EventManager.on(GameEvent.LEVEL_WIN, () => calls.push('t1-win'), t1);
  EventManager.on(GameEvent.LEVEL_FAIL, () => calls.push('t1-fail'), t1);
  EventManager.on(GameEvent.LEVEL_WIN, () => calls.push('t2-win'), t2);
  EventManager.targetOff(t1);
  EventManager.emit(GameEvent.LEVEL_WIN);
  EventManager.emit(GameEvent.LEVEL_FAIL);
  assert.deepEqual(calls, ['t2-win']);
});

test('emit 使用监听器快照：emit 期间新增的监听不会在本次调用', () => {
  const calls: string[] = [];
  EventManager.on('e', () => {
    calls.push('a');
    EventManager.on('e', () => calls.push('late'));
  });
  EventManager.emit('e');
  assert.deepEqual(calls, ['a']);
  EventManager.emit('e');
  assert.deepEqual(calls, ['a', 'a', 'late']);
});

test('emit 使用快照：emit 期间被 off 的监听在本次快照中仍会被调用', () => {
  const calls: string[] = [];
  const cb2 = () => calls.push('b');
  EventManager.on('e', () => {
    calls.push('a');
    EventManager.off('e', cb2);
  });
  EventManager.on('e', cb2);
  EventManager.emit('e');
  assert.deepEqual(calls, ['a', 'b']);
  calls.length = 0;
  EventManager.emit('e');
  assert.deepEqual(calls, ['a']);
});

test('clear 清空所有监听器', () => {
  EventManager.on('e1', () => {});
  EventManager.on('e2', () => {});
  assert.equal(EventManager.hasListener('e1'), true);
  EventManager.clear();
  assert.equal(EventManager.hasListener('e1'), false);
  assert.equal(EventManager.hasListener('e2'), false);
});

test('GameEvent 枚举值与名称一致且包含关键事件', () => {
  const keys = [
    'LEVEL_INIT_DONE', 'CAR_MOVE_START', 'CAR_MOVE_BLOCKED', 'CAR_PARKED', 'ROLE_BOARDED', 'CAR_FULL',
    'CAR_EXITED', 'PARKING_FREED', 'PARKING_UNLOCKED', 'ROLE_QUEUE_CHANGED', 'GARAGE_DISPENSED',
    'GARAGE_EMPTY', 'CAR_COLOR_REFRESHED', 'CAR_HELICOPTER_START', 'LEVEL_WIN', 'LEVEL_FAIL',
    'LEVEL_REVIVE', 'LEVEL_RESTART', 'LEVEL_PROGRESS_CHANGED', 'SETTING_CHANGED',
  ];
  for (const k of keys) {
    assert.equal((GameEvent as any)[k], k, `GameEvent.${k} 值应为其名称`);
  }
});

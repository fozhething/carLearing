// PerfConfig：画质档位、benchmark 映射、RoleLine 同屏角色上限联动
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Node } from 'cc';
import {
  QUALITY_PRESETS,
  getQuality,
  getQualityTier,
  resetQualityForTest,
  setQualityTier,
  tierFromBenchmark,
} from '../assets/scripts/game/PerfConfig';
import { RoleLine } from '../assets/scripts/game/RoleLine';
import { resetMock } from './helpers';

afterEach(() => {
  resetQualityForTest();
  resetMock();
});

test('QUALITY_PRESETS 与默认档 high：31 角色 / 60fps', () => {
  assert.deepEqual(QUALITY_PRESETS.low, { maxVisibleRoles: 16, targetFps: 30 });
  assert.deepEqual(QUALITY_PRESETS.mid, { maxVisibleRoles: 24, targetFps: 60 });
  assert.deepEqual(QUALITY_PRESETS.high, { maxVisibleRoles: 31, targetFps: 60 });
  resetQualityForTest();
  assert.equal(getQualityTier(), 'high');
  assert.deepEqual(getQuality(), { tier: 'high', maxVisibleRoles: 31, targetFps: 60 });
});

test('tierFromBenchmark 边界：缺失/非法/<0 → high；0~10 low；11~25 mid；>25 high', () => {
  assert.equal(tierFromBenchmark(null), 'high');
  assert.equal(tierFromBenchmark(undefined), 'high');
  assert.equal(tierFromBenchmark(-1), 'high');
  assert.equal(tierFromBenchmark(NaN as any), 'high');
  assert.equal(tierFromBenchmark(0), 'low');
  assert.equal(tierFromBenchmark(10), 'low');
  assert.equal(tierFromBenchmark(11), 'mid');
  assert.equal(tierFromBenchmark(25), 'mid');
  assert.equal(tierFromBenchmark(26), 'high');
  assert.equal(tierFromBenchmark(60), 'high');
});

test('setQualityTier / getQuality：切档生效，非法值回落 high，reset 恢复默认', () => {
  setQualityTier('low');
  assert.equal(getQualityTier(), 'low');
  assert.deepEqual(getQuality(), { tier: 'low', maxVisibleRoles: 16, targetFps: 30 });
  setQualityTier('mid');
  assert.equal(getQuality().maxVisibleRoles, 24);
  setQualityTier('bogus' as any);
  assert.equal(getQualityTier(), 'high');
  setQualityTier('low');
  resetQualityForTest();
  assert.equal(getQualityTier(), 'high');
});

test('RoleLine 默认可见上限跟随画质档：low=16，mid=24，high=31', () => {
  resetMock();
  const queue = new Array(40).fill('Blue');
  const root = new Node('Roles');
  const line = new RoleLine({ rolesRoot: root, spawnRole: () => new Node('role') });

  setQualityTier('low');
  line.sync(queue);
  assert.equal(line.count, 16);
  assert.equal(root.children.length, 16);

  setQualityTier('mid');
  line.sync(queue);
  assert.equal(line.count, 24);

  setQualityTier('high');
  line.sync(queue);
  assert.equal(line.count, 31);
  line.clear();
  resetQualityForTest();
});

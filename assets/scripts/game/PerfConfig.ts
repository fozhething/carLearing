// 画质分级配置（抖音/微信小游戏低端机自适应；纯 TS，禁止 import 'cc'）
export type QualityTier = 'low' | 'mid' | 'high';

export interface QualitySettings {
  tier: QualityTier;
  maxVisibleRoles: number;
  targetFps: number;
}

export const QUALITY_PRESETS: Record<QualityTier, { maxVisibleRoles: number; targetFps: number }> = {
  low: { maxVisibleRoles: 16, targetFps: 30 },
  mid: { maxVisibleRoles: 24, targetFps: 60 },
  high: { maxVisibleRoles: 31, targetFps: 60 },
};

let _tier: QualityTier = 'high';

/**
 * 设备 benchmarkLevel 映射画质档：
 * null/undefined/非法/<0 → high；0~10 → low；11~25 → mid；其余 → high。
 */
export function tierFromBenchmark(level: number | null | undefined): QualityTier {
  if (level === null || level === undefined) return 'high';
  if (typeof level !== 'number' || !isFinite(level) || level < 0) return 'high';
  if (level <= 10) return 'low';
  if (level <= 25) return 'mid';
  return 'high';
}

export function setQualityTier(tier: QualityTier): void {
  if (tier === 'low' || tier === 'mid' || tier === 'high') _tier = tier;
  else _tier = 'high';
}

export function getQualityTier(): QualityTier {
  return _tier;
}

export function getQuality(): QualitySettings {
  const preset = QUALITY_PRESETS[_tier];
  return { tier: _tier, maxVisibleRoles: preset.maxVisibleRoles, targetFps: preset.targetFps };
}

export function resetQualityForTest(): void {
  _tier = 'high';
}

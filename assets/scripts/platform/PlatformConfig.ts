// 平台配置（纯 TS 常量）：激励视频广告位 ID / 分享文案；上线前替换占位 ID
export type AdPlatform = 'wechat' | 'douyin';

export const AD_UNIT_IDS: Record<AdPlatform, string> = {
  wechat: 'REPLACE_WITH_WECHAT_REWARDED_AD_UNIT_ID',
  douyin: 'REPLACE_WITH_DOUYIN_REWARDED_AD_UNIT_ID',
};

export const SHARE_CONFIG = {
  title: '车子消消乐',
  query: '',
};

/** 广告位 ID 仍为占位符时不允许静默成功 */
export function isPlaceholderAdUnitId(id: string | null | undefined): boolean {
  if (!id || typeof id !== 'string') return true;
  const trimmed = id.trim();
  if (!trimmed) return true;
  return trimmed.indexOf('REPLACE_WITH_') === 0;
}

// 埋点日志（离线 Mock，只输出到控制台）
export class AnalyticsMock {
  static track(name: string, data?: any): void {
    if (data === undefined) {
      console.log('[Analytics:Mock] ' + name);
    } else {
      console.log('[Analytics:Mock] ' + name, data);
    }
  }

  static trackStartLevel(levelId: number): void {
    AnalyticsMock.track('level_start', { level: levelId });
  }

  static trackFinishLevel(levelId: number, result: 'win' | 'fail'): void {
    AnalyticsMock.track('level_finish', { level: levelId, result });
  }

  static trackAdClick(scene: string): void {
    AnalyticsMock.track('ad_click', { scene });
  }
}

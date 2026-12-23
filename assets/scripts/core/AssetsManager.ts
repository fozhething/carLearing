// Bundle / 资源加载与缓存（预制体、JSON、音频、材质）
import { assetManager, AudioClip, JsonAsset, Material, Prefab, resources } from 'cc';

type BundleLike = any;

function errText(err: any): string {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return err;
  return err.message || String(err);
}

export class AssetsManager {
  private static _bundles = new Map<string, BundleLike>();
  private static _bundleLoading = new Map<string, Promise<BundleLike>>();
  private static _assetCache = new Map<string, Promise<any>>();

  static getBundle(name: string): BundleLike | null {
    return AssetsManager._bundles.get(name) || null;
  }

  static preloadBundle(name: string): Promise<BundleLike> {
    if (!name) return Promise.reject(new Error('preloadBundle: bundle 名为空'));
    const cached = AssetsManager._bundles.get(name);
    if (cached) return Promise.resolve(cached);
    const loading = AssetsManager._bundleLoading.get(name);
    if (loading) return loading;

    // 引擎内置 resources bundle 直接用导出的 resources 对象
    if (name === 'resources') {
      const p = Promise.resolve(resources as BundleLike).then((b) => {
        AssetsManager._bundles.set(name, b);
        return b;
      });
      AssetsManager._bundleLoading.set(name, p);
      return p;
    }

    const p = new Promise<BundleLike>((resolve, reject) => {
      try {
        assetManager.loadBundle(name, (err: any, bundle: BundleLike) => {
          if (err || !bundle) {
            AssetsManager._bundleLoading.delete(name);
            reject(new Error(`加载 Bundle 失败 ${name}: ${errText(err)}`));
            return;
          }
          AssetsManager._bundles.set(name, bundle);
          resolve(bundle);
        });
      } catch (e) {
        AssetsManager._bundleLoading.delete(name);
        reject(new Error(`加载 Bundle 失败 ${name}: ${errText(e)}`));
      }
    });
    AssetsManager._bundleLoading.set(name, p);
    return p;
  }

  static async preloadBundles(names: string[], onProgress?: (loaded: number, total: number, name: string) => void): Promise<void> {
    const total = names.length;
    for (let i = 0; i < total; i++) {
      const name = names[i];
      await AssetsManager.preloadBundle(name);
      if (onProgress) onProgress(i + 1, total, name);
    }
  }

  private static _loadAsset<T>(bundleName: string, path: string, type: any, label: string): Promise<T> {
    if (!bundleName || !path) {
      return Promise.reject(new Error(`加载${label}失败 ${bundleName}:${path}: 参数为空`));
    }
    const key = `${bundleName}:${path}:${label}`;
    const cached = AssetsManager._assetCache.get(key);
    if (cached) return cached as Promise<T>;

    const p = AssetsManager.preloadBundle(bundleName).then(
      (bundle) =>
        new Promise<T>((resolve, reject) => {
          try {
            bundle.load(path, type, (err: any, asset: any) => {
              if (err || !asset) {
                AssetsManager._assetCache.delete(key);
                reject(new Error(`加载${label}失败 ${bundleName}:${path}: ${errText(err)}`));
                return;
              }
              resolve(asset as T);
            });
          } catch (e) {
            AssetsManager._assetCache.delete(key);
            reject(new Error(`加载${label}失败 ${bundleName}:${path}: ${errText(e)}`));
          }
        })
    );
    AssetsManager._assetCache.set(key, p);
    // 失败时移除缓存，允许重试
    p.catch(() => {
      if (AssetsManager._assetCache.get(key) === p) AssetsManager._assetCache.delete(key);
    });
    return p;
  }

  static loadPrefab(bundleName: string, path: string): Promise<Prefab> {
    return AssetsManager._loadAsset<Prefab>(bundleName, path, Prefab, '预制体');
  }

  static async loadJson(bundleName: string, path: string): Promise<any> {
    const asset = await AssetsManager._loadAsset<JsonAsset>(bundleName, path, JsonAsset, 'JSON');
    if (!asset || asset.json === undefined) {
      throw new Error(`加载JSON失败 ${bundleName}:${path}: JsonAsset 内容为空`);
    }
    return asset.json;
  }

  static loadAudioClip(bundleName: string, path: string): Promise<AudioClip> {
    return AssetsManager._loadAsset<AudioClip>(bundleName, path, AudioClip, '音频');
  }

  static loadMaterial(bundleName: string, path: string): Promise<Material> {
    return AssetsManager._loadAsset<Material>(bundleName, path, Material, '材质');
  }

  /** 清空缓存（测试用） */
  static resetForTest(): void {
    AssetsManager._bundles.clear();
    AssetsManager._bundleLoading.clear();
    AssetsManager._assetCache.clear();
  }
}

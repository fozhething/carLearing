// 把 Root 组件追加挂载到 CarColors.scene 的 Scene 节点（仅追加、幂等）
// 运行前请关闭 Cocos 编辑器，避免编辑器保存覆盖。
// 用法：node tools/attach-root.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const rootMetaPath = path.join(projectRoot, 'assets', 'scripts', 'core', 'Root.ts.meta');
const scenePath = path.join(projectRoot, 'assets', 'CarColorsGame', 'CarColors.scene');

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const compress = (uuid) => {
  const h = uuid.replace(/-/g, '');
  let out = h.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const v = parseInt(h.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};

if (!fs.existsSync(rootMetaPath)) throw new Error('先创建 Root.ts 并让编辑器生成 Root.ts.meta');
const uuid = JSON.parse(fs.readFileSync(rootMetaPath, 'utf8')).uuid;
const typeId = compress(uuid);
const arr = JSON.parse(fs.readFileSync(scenePath, 'utf8'));
const sceneNode = arr.find(
  (o) =>
    o &&
    o.__type__ === 'cc.Node' &&
    o._name === 'Scene' &&
    o._parent &&
    arr[o._parent.__id__].__type__ === 'cc.Scene'
);
if (!sceneNode) throw new Error('找不到场景 Scene 节点');
const nodeId = arr.indexOf(sceneNode);
const exists = arr.some((o) => o && o.__type__ === typeId);
if (!exists) {
  const idx = arr.length;
  arr.push({
    __type__: typeId,
    _name: '',
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: nodeId },
    _enabled: true,
    __prefab: null,
    _id: '',
  });
  sceneNode._components = sceneNode._components || [];
  sceneNode._components.push({ __id__: idx });
  fs.writeFileSync(scenePath, JSON.stringify(arr, null, 2) + '\n', 'utf8');
  console.log(`已把 Root(${typeId}) 挂到 Scene 节点`);
} else {
  console.log('Root 已经挂载，无需修改');
}

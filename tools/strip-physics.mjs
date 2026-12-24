// 移除 prefab / scene 中残留的 3D 物理组件（RigidBody、各类 Collider、关节），并重排 __id__ 引用。
// 背景：点选已改为纯数学，构建时关闭了 3D 物理模块；残留的物理组件会导致反序列化报错。
// 用法：node tools/strip-physics.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const ASSETS = path.join(ROOT, 'assets');

const PHYS_TYPES = new Set([
  'cc.RigidBody',
  'cc.BoxCollider',
  'cc.SphereCollider',
  'cc.CapsuleCollider',
  'cc.MeshCollider',
  'cc.CylinderCollider',
  'cc.ConeCollider',
  'cc.PlaneCollider',
  'cc.HingeJoint',
  'cc.FixedJoint',
  'cc.ConfigurableJoint',
  'cc.DistanceJoint',
  'cc.RevoluteJoint',
  'cc.WheelJoint',
  'cc.SpringJoint',
]);

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith('.prefab') || e.name.endsWith('.scene')) out.push(full);
  }
}

function stripFile(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(j)) return 0;
  const remove = new Set();
  for (let i = 0; i < j.length; i++) {
    const o = j[i];
    if (!o || !PHYS_TYPES.has(o.__type__)) continue;
    remove.add(i);
    // 组件对应的 CompPrefabInfo 一并移除
    if (o.__prefab && typeof o.__prefab.__id__ === 'number') {
      const pi = j[o.__prefab.__id__];
      if (pi && pi.__type__ === 'cc.CompPrefabInfo') remove.add(o.__prefab.__id__);
    }
  }
  if (remove.size === 0) return 0;

  // 清理所有对象中对被删对象的直接引用（如 node._components 里的物理组件）
  for (let i = 0; i < j.length; i++) {
    if (remove.has(i)) continue;
    const o = j[i];
    if (o && Array.isArray(o._components)) {
      o._components = o._components.filter((c) => !(c && remove.has(c.__id__)));
    }
  }

  // 检查是否还有别处引用被删对象（除被删对象自身之外）
  const extraRefs = [];
  const scan = (v, owner) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach((x) => scan(x, owner));
      return;
    }
    if (typeof v.__id__ === 'number' && remove.has(v.__id__)) extraRefs.push(owner);
    for (const k of Object.keys(v)) scan(v[k], owner);
  };
  for (let i = 0; i < j.length; i++) {
    if (!remove.has(i)) scan(j[i], i);
  }
  if (extraRefs.length) {
    console.warn(`  [warn] ${path.relative(ROOT, file)} 仍有额外引用: ${[...new Set(extraRefs)].join(',')}`);
  }

  // 压缩数组并建立 旧索引 -> 新索引 映射
  const map = new Map();
  const kept = [];
  for (let i = 0; i < j.length; i++) {
    if (remove.has(i)) continue;
    map.set(i, kept.length);
    kept.push(j[i]);
  }
  // 重写所有 __id__
  const remap = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach(remap);
      return;
    }
    if (typeof v.__id__ === 'number') {
      const ni = map.get(v.__id__);
      if (ni === undefined) throw new Error(`无法重映射 __id__=${v.__id__} (${path.relative(ROOT, file)})`);
      v.__id__ = ni;
    }
    for (const k of Object.keys(v)) remap(v[k]);
  };
  for (const o of kept) remap(o);

  fs.writeFileSync(file, JSON.stringify(kept, null, 2));
  return remove.size;
}

const files = [];
walk(ASSETS, files);
let total = 0;
for (const f of files) {
  const n = stripFile(f);
  if (n > 0) {
    total += n;
    console.log(`${path.relative(ROOT, f)}: 移除 ${n} 个对象`);
  }
}
console.log(`\n完成：共移除 ${total} 个物理组件/信息对象`);

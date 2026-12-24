#!/usr/bin/env node
// 静态性能审计（无第三方依赖）：包体、旧关卡 bundle、车辆预制体渲染器、贴图解码、UI 字号、规则层 cc 导入、物理引用
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');
const args = new Set(process.argv.slice(2));
const STRICT = args.has('--strict');
const JSON_OUT = args.has('--json');

const MAX_ASSETS_BYTES = 8 * 1024 * 1024;
const CAR_SPECS = { Sedan: 4, Minivan: 6, Bus: 10 };
const RULES_FILES = ['assets/scripts/game/GameModel.ts', 'assets/scripts/game/GameRules.ts'];
const BUNDLE_DIRS = [
  ['Audio', 'assets/CarColorsGame/Bundles/Audio'],
  ['UI', 'assets/CarColorsGame/Bundles/UI'],
  ['CarColorsCars', 'assets/CarColorsGame/Bundles/CarColorsCars'],
  ['CarColorsCharacter', 'assets/CarColorsGame/Bundles/CarColorsCharacter'],
  ['CarColorsLevels', 'assets/CarColorsGame/Bundles/CarColorsLevels'],
];

function walk(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (!predicate || predicate(full)) out.push(full);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

function mb(bytes) {
  return bytes / (1024 * 1024);
}

function fmtMB(bytes) {
  return `${mb(bytes).toFixed(2)}MB`;
}

function pngSize(buf) {
  if (buf.length < 24) return null;
  if (buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let off = 2;
  while (off + 9 < buf.length) {
    if (buf[off] !== 0xff) {
      off++;
      continue;
    }
    const marker = buf[off + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      off += 2;
      continue;
    }
    const len = buf.readUInt16BE(off + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(off + 5), w: buf.readUInt16BE(off + 7) };
    }
    off += 2 + len;
  }
  return null;
}

function auditAssetsSize() {
  const files = walk(ASSETS, (p) => !p.endsWith('.meta'));
  let total = 0;
  const top = {};
  for (const f of files) {
    const st = fs.statSync(f);
    total += st.size;
    const r = path.relative(ASSETS, f).replace(/\\/g, '/');
    const seg = r.split('/')[0];
    top[seg] = (top[seg] || 0) + st.size;
  }
  return { files: files.length, totalBytes: total, top };
}

function auditCarPrefab(type) {
  const file = path.join(ASSETS, 'CarColorsGame/Bundles/CarColorsCars', `${type}.prefab`);
  if (!fs.existsSync(file)) return { type, missing: true };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const nodes = [];
  const nodeIdx = new Map();
  data.forEach((o, i) => {
    if (o && o.__type__ === 'cc.Node') {
      nodes.push(o);
      nodeIdx.set(i, o);
    }
  });
  const parentOf = (n) => (n && n._parent ? nodeIdx.get(n._parent.__id__) : null);
  const nameChain = (n) => {
    const names = [];
    let cur = n;
    let guard = 0;
    while (cur && guard++ < 32) {
      names.push(cur._name || '');
      cur = parentOf(cur);
    }
    return names;
  };
  const buckets = { Meshs: 0, Wheels: 0, Seets: 0, other: 0 };
  let meshRenderers = 0;
  let spriteRenderers = 0;
  let arrowSprite = 0;
  for (const o of data) {
    if (!o || !o.__type__) continue;
    if (o.__type__ === 'cc.MeshRenderer' || o.__type__ === 'cc.SkinnedMeshRenderer') {
      meshRenderers++;
      const n = o.node ? nodeIdx.get(o.node.__id__) : null;
      const chain = nameChain(n);
      if (chain.includes('Meshs')) buckets.Meshs++;
      else if (chain.includes('Wheels')) buckets.Wheels++;
      else if (chain.includes('Seets')) buckets.Seets++;
      else buckets.other++;
    } else if (o.__type__ === 'cc.SpriteRenderer') {
      spriteRenderers++;
      const n = o.node ? nodeIdx.get(o.node.__id__) : null;
      const chain = nameChain(n);
      if (chain.includes('arrow')) arrowSprite++;
    }
  }
  let seats = 0;
  for (const n of nodes) {
    if (n._name !== 'Seets') continue;
    seats = (n._children || []).length;
    break;
  }
  const expectedSeats = CAR_SPECS[type];
  return {
    type,
    nodes: nodes.length,
    meshRenderers,
    spriteRenderers,
    arrowSprite,
    buckets,
    seats,
    expectedSeats,
    defaultActiveRenderers: 2 + 4 + seats + (arrowSprite ? 1 : 0),
    violations: [
      buckets.Meshs !== 16 ? `${type}: Meshs MeshRenderer 应 16，实际 ${buckets.Meshs}` : null,
      buckets.Wheels !== 4 ? `${type}: Wheels MeshRenderer 应 4，实际 ${buckets.Wheels}` : null,
      seats !== expectedSeats ? `${type}: Seets 应 ${expectedSeats}，实际 ${seats}` : null,
    ].filter(Boolean),
  };
}

function auditTextures() {
  const imgExt = /\.(png|jpe?g|webp)$/i;
  const files = walk(ASSETS, (p) => imgExt.test(p));
  let fileBytes = 0;
  let decodedBytes = 0;
  let counted = 0;
  const items = [];
  for (const f of files) {
    const st = fs.statSync(f);
    fileBytes += st.size;
    let dim = null;
    try {
      const ext = path.extname(f).toLowerCase();
      if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
        const buf = fs.readFileSync(f);
        dim = ext === '.png' ? pngSize(buf) : jpegSize(buf);
      }
    } catch {
      dim = null;
    }
    let rgba = 0;
    if (dim) {
      rgba = dim.w * dim.h * 4;
      decodedBytes += rgba;
      counted++;
    }
    items.push({ file: rel(f), bytes: st.size, dim, rgba });
  }
  items.sort((a, b) => b.bytes - a.bytes);
  return { count: files.length, counted, fileBytes, decodedBytes, items };
}

function auditUiLabels() {
  const dir = path.join(ASSETS, 'CarColorsGame/Bundles/UI');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.prefab')) : [];
  let labels = 0;
  const sizes = new Set();
  const perPrefab = [];
  for (const f of files) {
    let data = [];
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    let count = 0;
    for (const o of data) {
      if (o && o.__type__ === 'cc.Label') {
        count++;
        labels++;
        if (typeof o._fontSize === 'number') sizes.add(o._fontSize);
      }
    }
    perPrefab.push({ prefab: f.replace(/\.prefab$/, ''), labels: count });
  }
  return { labels, fontSizes: [...sizes].sort((a, b) => a - b), perPrefab };
}

function auditScripts() {
  const scripts = walk(path.join(ASSETS, 'scripts'), (p) => p.endsWith('.ts'));
  let physicsSystem = 0;
  let raycastClosest = 0;
  for (const f of scripts) {
    const text = fs.readFileSync(f, 'utf8');
    physicsSystem += (text.match(/PhysicsSystem/g) || []).length;
    raycastClosest += (text.match(/raycastClosest/g) || []).length;
  }
  const rules = RULES_FILES.map((relPath) => {
    const full = path.join(ROOT, relPath);
    const text = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
    const hasCcImport = /from\s+['"]cc['"]/.test(text);
    return { file: relPath, exists: fs.existsSync(full), hasCcImport };
  });
  return { scriptCount: scripts.length, physicsSystem, raycastClosest, rules };
}

function auditBundles() {
  const out = [];
  for (const [name, relDir] of BUNDLE_DIRS) {
    const dir = path.join(ROOT, relDir);
    const metaPath = path.join(ROOT, relDir + '.meta');
    const exists = fs.existsSync(dir);
    let isBundle = null;
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        isBundle = !!(meta.userData && meta.userData.isBundle);
      } catch {
        isBundle = null;
      }
    }
    const files = exists ? walk(dir, (p) => !p.endsWith('.meta')) : [];
    let bytes = 0;
    for (const f of files) bytes += fs.statSync(f).size;
    out.push({ name, dir: relDir, exists, isBundle, files: files.length, bytes });
  }
  return out;
}

const assetsSize = auditAssetsSize();
const carStats = ['Sedan', 'Bus', 'Minivan'].map(auditCarPrefab);
const textures = auditTextures();
const ui = auditUiLabels();
const scripts = auditScripts();
const bundles = auditBundles();
const hasLevelsBundle = fs.existsSync(path.join(ASSETS, 'CarColorsGame/Bundles/CarColorsLevels'));

const violations = [];
if (hasLevelsBundle) violations.push('assets/CarColorsGame/Bundles/CarColorsLevels 仍存在（旧关卡 bundle 28MB 应删除）');
if (assetsSize.totalBytes > MAX_ASSETS_BYTES) {
  violations.push(`assets 非 meta 总大小 ${fmtMB(assetsSize.totalBytes)} 超过阈值 ${fmtMB(MAX_ASSETS_BYTES)}`);
}
for (const car of carStats) {
  if (car.missing) violations.push(`缺少车辆预制体 ${car.type}.prefab`);
  else violations.push(...car.violations);
}
for (const r of scripts.rules) {
  if (!r.exists) violations.push(`缺少规则文件 ${r.file}`);
  else if (r.hasCcImport) violations.push(`${r.file} 禁止 import 'cc'`);
}

const result = {
  ok: violations.length === 0,
  assetsSize,
  hasLevelsBundle,
  carStats,
  textures,
  uiLabels: ui,
  scripts,
  bundles,
  violations,
};

if (JSON_OUT) {
  process.stdout.write(JSON.stringify(result));
  process.exit(STRICT && !result.ok ? 1 : 0);
}

const lines = [];
lines.push('=== 性能静态审计 ===');
lines.push(`assets 非 meta：${assetsSize.files} 个文件，${fmtMB(assetsSize.totalBytes)}（阈值 ≤ ${fmtMB(MAX_ASSETS_BYTES)}）`);
const topSorted = Object.entries(assetsSize.top).sort((a, b) => b[1] - a[1]);
for (const [k, v] of topSorted) lines.push(`  - assets/${k}: ${fmtMB(v)}`);
lines.push(`CarColorsLevels 旧关卡 bundle 存在：${hasLevelsBundle ? '是（需删除）' : '否'}`);
lines.push('');
lines.push('车辆预制体：');
for (const c of carStats) {
  if (c.missing) {
    lines.push(`  - ${c.type}: 缺失`);
    continue;
  }
  lines.push(
    `  - ${c.type}: 节点 ${c.nodes} / MeshRenderer ${c.meshRenderers}（Meshs ${c.buckets.Meshs} / Wheels ${c.buckets.Wheels} / Seets ${c.buckets.Seets} / other ${c.buckets.other}）/ SpriteRenderer ${c.spriteRenderers} / 座位 ${c.seats}（期望 ${c.expectedSeats}）/ 默认激活渲染器估算 ${c.defaultActiveRenderers}`
  );
}
lines.push('');
lines.push(
  `贴图：${textures.count} 张，文件合计 ${fmtMB(textures.fileBytes)}，可解析 ${textures.counted} 张解码 RGBA 约 ${fmtMB(textures.decodedBytes)}`
);
for (const it of textures.items.slice(0, 5)) {
  const dim = it.dim ? `${it.dim.w}x${it.dim.h}` : '未知尺寸';
  lines.push(`  - ${it.file} ${fmtMB(it.bytes)} ${dim}`);
}
lines.push('');
lines.push(`UI Label：${ui.labels} 个，字号 ${ui.fontSizes.join(' / ') || '无'}（${ui.fontSizes.length} 档）`);
lines.push(
  `脚本：${scripts.scriptCount} 个 .ts；PhysicsSystem 出现 ${scripts.physicsSystem} 次 / raycastClosest 出现 ${scripts.raycastClosest} 次`
);
for (const r of scripts.rules) {
  lines.push(`  - ${r.file}: ${r.exists ? (r.hasCcImport ? '违规 import cc' : '无 cc 导入') : '缺失'}`);
}
lines.push('');
lines.push('Bundle：');
for (const b of bundles) {
  lines.push(`  - ${b.name}: ${b.exists ? `${b.files} 文件 ${fmtMB(b.bytes)} isBundle=${b.isBundle}` : '不存在'}`);
}
lines.push('');
if (violations.length) {
  lines.push('违规项：');
  for (const v of violations) lines.push(`  ✗ ${v}`);
  lines.push(`结果：FAIL（${violations.length} 项）`);
} else {
  lines.push('结果：PASS');
}
process.stdout.write(lines.join('\n') + '\n');
process.exit(STRICT && violations.length > 0 ? 1 : 0);

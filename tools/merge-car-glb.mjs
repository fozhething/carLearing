// 车辆网格合并工具（纯 Node，无第三方依赖）：
// 1) 默认模式：读取 3 个车型 prefab，把每个「车型 × 颜色」的车身 + 4 个轮子合并成 1 个网格，
//    输出到 assets/Res/Model/CarsMerged/<Type>_<Color>.glb（top/座椅/箭头不参与合并）。
// 2) --apply 模式：Cocos 导入新 glb 并生成 .meta 后，把 prefab 的颜色组网格指向合并网格，
//    颜色组节点变换归零、top 子节点继承原颜色组变换、Wheels 的 MeshRenderer 禁用。
// 用法：
//   node tools/merge-car-glb.mjs            # 生成合并 glb
//   node tools/merge-car-glb.mjs --apply    # 更新 prefab（需先让 Cocos 导入新 glb）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const CARS_DIR = path.join(ROOT, 'assets', 'Res', 'Model', 'Cars');
const OUT_DIR = path.join(ROOT, 'assets', 'Res', 'Model', 'CarsMerged');
const PREFAB_DIR = path.join(ROOT, 'assets', 'CarColorsGame', 'Bundles', 'CarColorsCars');
const TYPES = ['Sedan', 'Bus', 'Minivan'];

// ---------------------------------------------------------------------------
// GLB 读写
// ---------------------------------------------------------------------------
function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('utf8', 0, 4) !== 'glTF') throw new Error('不是 glb: ' + file);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen).trim());
  const binStart = 20 + jsonLen + 8;
  const bin = buf.subarray(binStart);
  return { json, bin };
}

// 原 glb 是 Draco 压缩的，纯 Node 解不开；这里直接读取 Cocos 导入后已解码的 library 网格数据
// （library/<前2位>/<meshUuid>.json 描述结构 + 同名 .bin 存顶点/索引，即引擎实际渲染用的数据）。
const ATTR_BYTES = { 32: 12, 21: 8, 44: 16 }; // 32=RGB32F, 21=RG32F, 44=RGBA32F

function readLibraryMesh(meshUuid) {
  const jf = path.join(ROOT, 'library', meshUuid.slice(0, 2), meshUuid + '.json');
  const bf = jf.slice(0, -5) + '.bin';
  if (!fs.existsSync(jf) || !fs.existsSync(bf)) {
    throw new Error('缺少已导入的 library 网格数据（先在 Cocos 里导入一次）: ' + meshUuid);
  }
  const mesh = JSON.parse(fs.readFileSync(jf, 'utf8'));
  const bin = fs.readFileSync(bf);
  const st = mesh._struct;
  const prims = [];
  for (const prim of st.primitives) {
    if (prim.vertexBundelIndices.length !== 1) throw new Error('暂不支持多 vertexBundle: ' + meshUuid);
    const vb = st.vertexBundles[prim.vertexBundelIndices[0]];
    const stride = vb.view.stride;
    const base = vb.view.offset;
    let off = 0;
    let posOff = -1, norOff = -1, uvOff = -1;
    for (const a of vb.attributes) {
      const size = ATTR_BYTES[a.format];
      if (!size) throw new Error('未知顶点格式 ' + a.format + ' @ ' + meshUuid);
      if (a.name === 'a_position') posOff = off;
      else if (a.name === 'a_normal') norOff = off;
      else if (a.name === 'a_texCoord') uvOff = off;
      off += size;
    }
    if (off !== stride) throw new Error(`顶点 stride 不符 ${meshUuid}: ${off} vs ${stride}`);
    if (posOff < 0 || norOff < 0 || uvOff < 0) throw new Error('缺少必要顶点属性: ' + meshUuid);
    const count = vb.view.count;
    const positions = new Float64Array(count * 3);
    const normals = new Float64Array(count * 3);
    const uvs = new Float64Array(count * 2);
    for (let i = 0; i < count; i++) {
      const o = base + i * stride;
      positions[i * 3] = bin.readFloatLE(o + posOff);
      positions[i * 3 + 1] = bin.readFloatLE(o + posOff + 4);
      positions[i * 3 + 2] = bin.readFloatLE(o + posOff + 8);
      normals[i * 3] = bin.readFloatLE(o + norOff);
      normals[i * 3 + 1] = bin.readFloatLE(o + norOff + 4);
      normals[i * 3 + 2] = bin.readFloatLE(o + norOff + 8);
      uvs[i * 2] = bin.readFloatLE(o + uvOff);
      uvs[i * 2 + 1] = bin.readFloatLE(o + uvOff + 4);
    }
    const iv = prim.indexView;
    const indices = [];
    if (iv) {
      for (let i = 0; i < iv.count; i++) {
        const o = iv.offset + i * iv.stride;
        indices.push(iv.stride === 2 ? bin.readUInt16LE(o) : bin.readUInt32LE(o));
      }
    } else {
      for (let i = 0; i < count; i++) indices.push(i);
    }
    prims.push({ positions, normals, uvs, indices });
  }
  return { prims };
}

// ---------------------------------------------------------------------------
// 4x4 矩阵与 TRS
// ---------------------------------------------------------------------------
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mulMat(a, b) {
  const r = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r2 = 0; r2 < 4; r2++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r2] * b[c * 4 + k];
      r[c * 4 + r2] = s;
    }
  }
  return r;
}

function trsToMat(pos, quat, scale) {
  const px = pos ? pos.x || 0 : 0, py = pos ? pos.y || 0 : 0, pz = pos ? pos.z || 0 : 0;
  const sx = scale ? scale.x : 1, sy = scale ? scale.y : 1, sz = scale ? scale.z : 1;
  let x = quat ? quat.x || 0 : 0, y = quat ? quat.y || 0 : 0, z = quat ? quat.z || 0 : 0, w = quat ? quat.w : 1;
  const len = Math.hypot(x, y, z, w) || 1;
  x /= len; y /= len; z /= len; w /= len;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  // 列主序：R * S
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    px, py, pz, 1,
  ];
}

function isIdentityTrs(node) {
  const p = node._lpos, q = node._lrot, s = node._lscale;
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  if (p && (!near(p.x, 0) || !near(p.y, 0) || !near(p.z, 0))) return false;
  if (s && (!near(s.x, 1) || !near(s.y, 1) || !near(s.z, 1))) return false;
  if (q && (!near(q.x, 0) || !near(q.y, 0) || !near(q.z, 0) || !near(q.w, 1))) return false;
  return true;
}

function invert3x3(m) {
  // m 为列主序 4x4 的左上 3x3
  const a = m[0], b = m[4], c = m[8];
  const d = m[1], e = m[5], f = m[9];
  const g = m[2], h = m[6], i = m[10];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error('矩阵不可逆');
  const inv = [
    A / det, B / det, C / det,
    -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det,
    (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det,
  ];
  return inv;
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function transformNormal(invT, x, y, z) {
  const nx = invT[0] * x + invT[3] * y + invT[6] * z;
  const ny = invT[1] * x + invT[4] * y + invT[7] * z;
  const nz = invT[2] * x + invT[5] * y + invT[8] * z;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

// ---------------------------------------------------------------------------
// 资源引用 -> 已解码网格几何
// ---------------------------------------------------------------------------
function geometryByMeshRef(meshRef) {
  if (!String(meshRef).includes('@')) throw new Error('缺少子资产 id: ' + meshRef);
  return readLibraryMesh(String(meshRef));
}

// ---------------------------------------------------------------------------
// prefab 读取
// ---------------------------------------------------------------------------
function readPrefab(type) {
  const file = path.join(PREFAB_DIR, type + '.prefab');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const root = j.find((o) => o.__type__ === 'cc.Prefab');
  const rootNodeId = root.data.__id__;
  const rootNode = j[rootNodeId];
  const child = (node, name) => {
    const ref = (node._children || []).find((c) => j[c.__id__]._name === name);
    return ref ? j[ref.__id__] : null;
  };
  const mrOf = (node) => {
    for (const c of node._components || []) {
      const comp = j[c.__id__];
      if (comp && comp.__type__ === 'cc.MeshRenderer') return comp;
    }
    return null;
  };
  return { file, j, rootNode, child, mrOf };
}

function composeTransform(parentMat, node) {
  const local = trsToMat(node._lpos, node._lrot, node._lscale);
  return mulMat(parentMat, local);
}

// ---------------------------------------------------------------------------
// 写 GLB
// ---------------------------------------------------------------------------
function pad4(n) { return (n + 3) & ~3; }

function writeMergedGlb(outFile, name, arrays) {
  const { positions, normals, uvs, indices } = arrays;
  const vertexCount = positions.length / 3;
  const indexCount = indices.length;
  const useU32 = vertexCount > 65535;
  const idxBytes = indexCount * (useU32 ? 4 : 2);

  const posBuf = Buffer.alloc(vertexCount * 12);
  const norBuf = Buffer.alloc(vertexCount * 12);
  const uvBuf = Buffer.alloc(vertexCount * 8);
  const idxBuf = Buffer.alloc(idxBytes);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    posBuf.writeFloatLE(x, i * 12); posBuf.writeFloatLE(y, i * 12 + 4); posBuf.writeFloatLE(z, i * 12 + 8);
    norBuf.writeFloatLE(normals[i * 3], i * 12); norBuf.writeFloatLE(normals[i * 3 + 1], i * 12 + 4); norBuf.writeFloatLE(normals[i * 3 + 2], i * 12 + 8);
    uvBuf.writeFloatLE(uvs[i * 2], i * 8); uvBuf.writeFloatLE(uvs[i * 2 + 1], i * 8 + 4);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  for (let i = 0; i < indexCount; i++) {
    if (useU32) idxBuf.writeUInt32LE(indices[i], i * 4);
    else idxBuf.writeUInt16LE(indices[i], i * 2);
  }

  const chunks = [
    { data: posBuf, target: 34962 },
    { data: norBuf, target: 34962 },
    { data: uvBuf, target: 34962 },
    { data: idxBuf, target: 34963 },
  ];
  const bufferViews = [];
  let binLen = 0;
  for (const c of chunks) {
    bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: c.data.length, target: c.target });
    binLen += c.data.length;
    const pad = pad4(binLen) - binLen;
    if (pad > 0) binLen += pad;
  }
  const binBuf = Buffer.alloc(binLen);
  for (let i = 0; i < chunks.length; i++) chunks[i].data.copy(binBuf, bufferViews[i].byteOffset);

  const accessors = [
    { bufferView: 0, componentType: 5126, count: vertexCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
    { bufferView: 1, componentType: 5126, count: vertexCount, type: 'VEC3' },
    { bufferView: 2, componentType: 5126, count: vertexCount, type: 'VEC2' },
    { bufferView: 3, componentType: useU32 ? 5125 : 5123, count: indexCount, type: 'SCALAR' },
  ];
  const json = {
    asset: { version: '2.0', generator: 'car-mesh-merge' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, mode: 4 }] }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = Buffer.alloc(pad4(jsonBuf.length) - jsonBuf.length, 0x20);
  const binPad = Buffer.alloc(pad4(binBuf.length) - binBuf.length, 0);
  const jsonChunk = Buffer.concat([jsonBuf, jsonPad]);
  const binChunk = Buffer.concat([binBuf, binPad]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonChunk.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(binChunk.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(outFile, Buffer.concat([header, jh, jsonChunk, bh, binChunk]));
  return { vertexCount, indexCount, triCount: indexCount / 3, bbox: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] } };
}

// ---------------------------------------------------------------------------
// 生成合并 glb
// ---------------------------------------------------------------------------
function collectParts(type) {
  const pf = readPrefab(type);
  const meshs = pf.child(pf.rootNode, 'Meshs');
  const wheels = pf.child(pf.rootNode, 'Wheels');
  if (!meshs || !wheels) throw new Error(type + ' 缺少 Meshs/Wheels');
  if (!isIdentityTrs(meshs) || !isIdentityTrs(wheels)) throw new Error(type + ' Meshs/Wheels 节点不是单位变换');
  const meshsMat = trsToMat(meshs._lpos, meshs._lrot, meshs._lscale);
  const wheelsMat = trsToMat(wheels._lpos, wheels._lrot, wheels._lscale);
  const result = [];
  for (const cref of meshs._children || []) {
    const group = pf.j[cref.__id__];
    const color = group._name;
    const groupMat = composeTransform(meshsMat, group);
    const gmr = pf.mrOf(group);
    if (!gmr) throw new Error(`${type}/${color} 颜色组缺少 MeshRenderer`);
    const parts = [{ name: 'body', meshUuid: gmr._mesh.__uuid__, mat: groupMat }];
    for (const wref of wheels._children || []) {
      const wn = pf.j[wref.__id__];
      const wmr = pf.mrOf(wn);
      if (!wmr) throw new Error(`${type}/${color} 轮子 ${wn._name} 缺少 MeshRenderer`);
      parts.push({ name: wn._name, meshUuid: wmr._mesh.__uuid__, mat: composeTransform(wheelsMat, wn) });
    }
    result.push({ color, parts });
  }
  return result;
}

function buildMerged(type, color, parts) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let expectedTris = 0;
  for (const part of parts) {
    const { prims } = geometryByMeshRef(part.meshUuid);
    const invT = invert3x3(part.mat);
    for (const p of prims) {
      const base = positions.length / 3;
      expectedTris += p.indices.length / 3;
      for (let i = 0; i < p.positions.length / 3; i++) {
        const [x, y, z] = transformPoint(part.mat, p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2]);
        positions.push(x, y, z);
        if (p.normals) {
          const [nx, ny, nz] = transformNormal(invT, p.normals[i * 3], p.normals[i * 3 + 1], p.normals[i * 3 + 2]);
          normals.push(nx, ny, nz);
        } else {
          normals.push(0, 1, 0);
        }
        if (p.uvs) uvs.push(p.uvs[i * 2], p.uvs[i * 2 + 1]);
        else uvs.push(0, 0);
      }
      for (const idx of p.indices) indices.push(idx + base);
    }
  }
  for (const v of positions) if (!Number.isFinite(v)) throw new Error(`非有限坐标 ${type}/${color}`);
  return { positions, normals, uvs, indices, expectedTris };
}

function generate() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const type of TYPES) {
    const colors = collectParts(type);
    for (const { color, parts } of colors) {
      const merged = buildMerged(type, color, parts);
      const name = `${type}_${color}`;
      const outFile = path.join(OUT_DIR, name + '.glb');
      const stat = writeMergedGlb(outFile, name, merged);
      if (Math.abs(stat.triCount - merged.expectedTris) > 0.01) throw new Error('合并三角面数不符');
      // 回读校验（JSON 可解析、accessor 数量与 BIN 长度一致）
      const backBuf = fs.readFileSync(outFile);
      const backJsonLen = backBuf.readUInt32LE(12);
      const backJson = JSON.parse(backBuf.toString('utf8', 20, 20 + backJsonLen).trim());
      const backBinLen = backBuf.readUInt32LE(20 + backJsonLen);
      if (backJson.accessors[0].count !== stat.vertexCount || backJson.accessors[3].count !== stat.indexCount) {
        throw new Error('回读校验失败 ' + name);
      }
      if (backBinLen !== backJson.buffers[0].byteLength) throw new Error('BIN 长度校验失败 ' + name);
      console.log(
        `${name.padEnd(16)} tris=${String(stat.triCount).padStart(4)} verts=${String(stat.vertexCount).padStart(4)} ` +
          `bbox=[${stat.bbox.min.map((v) => v.toFixed(2)).join(',')}]..[${stat.bbox.max.map((v) => v.toFixed(2)).join(',')}] ` +
          `parts=${parts.map((p) => p.name).join('+')}`
      );
    }
  }
  console.log(`\n生成完成：${TYPES.length * 8} 个 glb -> ${path.relative(ROOT, OUT_DIR)}`);
}

// ---------------------------------------------------------------------------
// --apply：Cocos 导入后更新 prefab
// ---------------------------------------------------------------------------
function findMergedMeshUuid(type, color) {
  const metaFile = path.join(OUT_DIR, `${type}_${color}.glb.meta`);
  if (!fs.existsSync(metaFile)) throw new Error('尚未导入合并 glb（缺少 meta）: ' + metaFile);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const meshes = Object.values(meta.subMetas || {}).filter((s) => s.importer === 'gltf-mesh');
  if (meshes.length !== 1) throw new Error(`${type}_${color} 期望 1 个网格子资产，实际 ${meshes.length}`);
  return meshes[0].uuid;
}

function apply() {
  for (const type of TYPES) {
    const pf = readPrefab(type);
    const meshs = pf.child(pf.rootNode, 'Meshs');
    const wheels = pf.child(pf.rootNode, 'Wheels');
    const log = [];
    for (const cref of meshs._children || []) {
      const group = pf.j[cref.__id__];
      const color = group._name;
      const newMeshUuid = findMergedMeshUuid(type, color);
      const gmr = pf.mrOf(group);
      if (!gmr) throw new Error(`${type}/${color} 缺少 MeshRenderer`);
      // 把颜色组原变换交给 top 子节点（合并网格已把该变换烘焙进顶点）
      const oldPos = group._lpos;
      const oldRot = group._lrot;
      const oldScale = group._lscale;
      const topRef = (group._children || []).find((c) => pf.j[c.__id__]._name === 'top');
      if (!topRef) throw new Error(`${type}/${color} 缺少 top 子节点`);
      const top = pf.j[topRef.__id__];
      if (!isIdentityTrs(top)) throw new Error(`${type}/${color} 的 top 节点不是单位变换，需检查`);
      top._lpos = { __type__: 'cc.Vec3', x: oldPos.x, y: oldPos.y, z: oldPos.z };
      top._lrot = { __type__: 'cc.Quat', x: oldRot.x, y: oldRot.y, z: oldRot.z, w: oldRot.w };
      top._lscale = { __type__: 'cc.Vec3', x: oldScale.x, y: oldScale.y, z: oldScale.z };
      // 颜色组归零、网格换成合并网格
      group._lpos = { __type__: 'cc.Vec3', x: 0, y: 0, z: 0 };
      group._lrot = { __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 };
      group._lscale = { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 };
      gmr._mesh = { __uuid__: newMeshUuid, __expectedType__: 'cc.Mesh' };
      log.push(color);
    }
    for (const wref of wheels._children || []) {
      const wn = pf.j[wref.__id__];
      const wmr = pf.mrOf(wn);
      if (wmr) wmr._enabled = false;
    }
    fs.writeFileSync(pf.file, JSON.stringify(pf.j, null, 2));
    console.log(`${type}.prefab 已更新：${log.length} 个颜色组 -> 合并网格；4 个轮子 MeshRenderer 已禁用`);
  }
  console.log('\napply 完成。请回到 Cocos Creator 重新加载场景/预览验证。');
}

const mode = process.argv.includes('--apply') ? 'apply' : 'generate';
if (mode === 'apply') apply();
else generate();

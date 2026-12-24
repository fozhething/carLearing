// PerfAudit：静态性能门禁（包体、旧关卡 bundle、车辆预制体结构、规则层 cc 导入）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_ASSETS_BYTES = 8 * 1024 * 1024;

function audit(): any {
  const out = execFileSync(process.execPath, ['tools/perf-audit.mjs', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(out);
}

test('perf-audit：旧关卡 bundle 已删除，assets 非 meta 总大小 ≤ 8MB，严格模式无违规', () => {
  const r = audit();
  assert.equal(r.hasLevelsBundle, false, 'CarColorsLevels 旧关卡 bundle 应已删除');
  assert.ok(r.assetsSize.totalBytes <= MAX_ASSETS_BYTES, `assets 大小 ${r.assetsSize.totalBytes} 应 ≤ 8MB`);
  assert.deepEqual(r.violations, []);
  assert.equal(r.ok, true);
  // 命令行严格模式退出码 0
  assert.doesNotThrow(() =>
    execFileSync(process.execPath, ['tools/perf-audit.mjs', '--strict'], { cwd: ROOT, stdio: 'pipe' })
  );
});

test('perf-audit：三车型节点数/MeshRenderer/座位数与规格一致', () => {
  const r = audit();
  const byType: Record<string, any> = {};
  for (const c of r.carStats) byType[c.type] = c;
  const expected: Record<string, { nodes: number; mr: number; seats: number; meshs: number }> = {
    Sedan: { nodes: 29, mr: 24, seats: 4, meshs: 16 },
    Bus: { nodes: 35, mr: 30, seats: 10, meshs: 16 },
    Minivan: { nodes: 31, mr: 26, seats: 6, meshs: 16 },
  };
  for (const type of Object.keys(expected)) {
    const c = byType[type];
    assert.ok(c, `缺少 ${type} 审计数据`);
    assert.equal(c.nodes, expected[type].nodes, `${type} 节点数`);
    assert.equal(c.meshRenderers, expected[type].mr, `${type} MeshRenderer 数`);
    assert.equal(c.buckets.Meshs, expected[type].meshs, `${type} Meshs MeshRenderer 数`);
    assert.equal(c.buckets.Wheels, 4, `${type} Wheels MeshRenderer 数`);
    assert.equal(c.buckets.Seets, expected[type].seats, `${type} 座位数`);
    assert.equal(c.seats, expected[type].seats, `${type} Seets 子节点数`);
  }
});

test('perf-audit：规则层 GameModel/GameRules 无 cc 导入；静态统计可读', () => {
  const r = audit();
  for (const rule of r.scripts.rules) {
    assert.equal(rule.exists, true, `${rule.file} 应存在`);
    assert.equal(rule.hasCcImport, false, `${rule.file} 禁止 import 'cc'`);
  }
  assert.ok(r.textures.count >= 20, `贴图数 ${r.textures.count}`);
  assert.ok(r.textures.decodedBytes > 10 * 1024 * 1024, '解码贴图统计应包含主要 UI 大图');
  assert.ok(r.uiLabels.labels > 0);
  assert.ok(r.uiLabels.fontSizes.length >= 1);
  assert.ok(r.bundles.some((b: any) => b.name === 'CarColorsCars' && b.isBundle));
  // 阶段 C：输入点选已改纯数学，脚本中不应再引用 3D 物理
  assert.equal(r.scripts.physicsSystem, 0, 'assets/scripts 中不应再出现 PhysicsSystem');
  assert.equal(r.scripts.raycastClosest, 0, 'assets/scripts 中不应再出现 raycastClosest');
});

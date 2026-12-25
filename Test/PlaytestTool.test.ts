// PlaytestTool：PRNG、不变量、bot 确定性、策略差异、CLI/报告结构
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameModel } from '../assets/scripts/game/GameModel';
import { LevelConfig } from '../assets/scripts/game/GameTypes';
import {
  POLICY_CONFIG,
  buildPlaytestReport,
  checkInvariants,
  loadLevels,
  parseCliArgs,
  parseLevelsArg,
  renderCsv,
  renderMarkdown,
  runSingle,
  seededRng,
  writeReport,
} from '../tools/playtest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function levelConfig(levelId: number): LevelConfig {
  const loaded = loadLevels();
  assert.deepEqual(loaded.errors, []);
  const cfg = loaded.levels.find((l) => l.levelId === levelId);
  assert.ok(cfg, `缺少关卡 ${levelId}`);
  return cfg as LevelConfig;
}

test('seededRng：同 seed 序列一致、不同 seed 不同、范围 [0,1)', () => {
  const a = seededRng(20261226);
  const b = seededRng(20261226);
  const c = seededRng(20261227);
  let diff = false;
  for (let i = 0; i < 20; i++) {
    const va = a();
    const vb = b();
    const vc = c();
    assert.equal(va, vb);
    assert.ok(va >= 0 && va < 1);
    assert.ok(vc >= 0 && vc < 1);
    if (va !== vc) diff = true;
  }
  assert.equal(diff, true);
});

test('checkInvariants：初始关卡 0 违例；人为破坏车位/队列/roleNum/车库能检出', () => {
  const cfg = levelConfig(4); // 含车库
  const m = new GameModel({ rng: seededRng(1) });
  m.initLevel(cfg);
  assert.deepEqual(checkInvariants(m), []);

  // 车位：inuse 但无 carId / empty 却有 carId / locked 有 carId / slot7 empty
  const m1 = new GameModel({ rng: seededRng(1) });
  m1.initLevel(cfg);
  m1.parkings[0].state = 'inuse';
  m1.parkings[0].carId = null;
  m1.parkings[1].state = 'empty';
  m1.parkings[1].carId = 'c404';
  m1.parkings[4].carId = 'c405';
  m1.parkings[7].state = 'empty';
  const v1 = checkInvariants(m1);
  assert.ok(v1.some((x) => x.indexOf('车位 0') >= 0));
  assert.ok(v1.some((x) => x.indexOf('车位 1') >= 0));
  assert.ok(v1.some((x) => x.indexOf('车位 4') >= 0));
  assert.ok(v1.some((x) => x.indexOf('车位 7') >= 0));

  // 队列/roleNum/颜色守恒
  const m2 = new GameModel({ rng: seededRng(1) });
  m2.initLevel(cfg);
  m2.roleQueue.pop();
  m2.cars[0].roleNum = 999;
  const v2 = checkInvariants(m2);
  assert.ok(v2.some((x) => x.indexOf('乘客总数不守恒') >= 0));
  assert.ok(v2.some((x) => x.indexOf('roleNum=999') >= 0));

  // 车库 remaining / busy 异常
  const m3 = new GameModel({ rng: seededRng(1) });
  m3.initLevel(cfg);
  m3.garages[0].remaining = 12345;
  m3.garages[0].busy = true;
  const v3 = checkInvariants(m3);
  assert.ok(v3.some((x) => x.indexOf('remaining=12345') >= 0));
  assert.ok(v3.some((x) => x.indexOf('busy=true') >= 0));
});

test('bot 可复现：同 seed + policy 在同一关得到完全相同的 steps/result/toolUses', () => {
  for (const id of [1, 2]) {
    const cfg = levelConfig(id);
    const r1 = runSingle(cfg, { policy: 'standard', seed: 424242, maxSteps: 2000 });
    const r2 = runSingle(cfg, { policy: 'standard', seed: 424242, maxSteps: 2000 });
    assert.equal(r1.result, r2.result, `L${id} result 应一致`);
    assert.equal(r1.steps, r2.steps, `L${id} steps 应一致`);
    assert.equal(r1.failReason, r2.failReason);
    assert.deepEqual(r1.toolUses, r2.toolUses);
    assert.deepEqual(r1.unlocks, r2.unlocks);
    assert.equal(r1.invariants.length, 0, `L${id} 不应有运行时不变量违例`);
  }
});

test('策略差异：free 不解锁；standard 会按需解锁；tools 能用道具；full 能用直升机', () => {
  assert.equal(POLICY_CONFIG.free.unlockShare, false);
  assert.equal(POLICY_CONFIG.free.unlockAd, false);
  assert.equal(POLICY_CONFIG.free.maxRefresh, 0);
  assert.equal(POLICY_CONFIG.free.maxSort, 0);
  assert.equal(POLICY_CONFIG.standard.unlockShare, true);
  assert.equal(POLICY_CONFIG.standard.unlockAd, true);
  assert.ok(POLICY_CONFIG.tools.maxRefresh > 0 && POLICY_CONFIG.tools.maxSort > 0);
  assert.equal(POLICY_CONFIG.full.allowHelicopter, true);
  assert.ok(POLICY_CONFIG.full.maxRevive > 0);

  const cfg2 = levelConfig(2);
  const freeRun = runSingle(cfg2, { policy: 'free', seed: 12345, maxSteps: 2000 });
  assert.equal(freeRun.unlocks.share, 0, 'free 策略不应分享解锁');
  assert.equal(freeRun.unlocks.ad, 0, 'free 策略不应广告解锁');
  assert.equal(freeRun.toolUses.refresh, 0);
  assert.equal(freeRun.toolUses.sort, 0);
  assert.equal(freeRun.toolUses.helicopter, 0);

  // standard 在 L2 需要时会解锁车位（多 seed 中至少一局解锁）
  let unlocked = false;
  for (const seed of [12345, 22222, 33333, 44444]) {
    const r = runSingle(cfg2, { policy: 'standard', seed, maxSteps: 2000 });
    if (r.unlocks.share + r.unlocks.ad > 0) unlocked = true;
  }
  assert.equal(unlocked, true, 'standard 策略应在需要时解锁车位');

  // tools/full 在较难关（L3/L4）多 seed 中应尝试使用道具/直升机
  const cfg3 = levelConfig(3);
  let toolUsed = false;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const r = runSingle(cfg3, { policy: 'tools', seed, maxSteps: 2000 });
    if (r.toolUses.refresh + r.toolUses.sort > 0) toolUsed = true;
    assert.equal(r.unlocks.share <= 1, true, '分享解锁最多 1 次');
    assert.ok(r.unlocks.ad <= 2, '广告解锁最多 2 次');
  }
  assert.ok(toolUsed, 'tools 策略应使用 refresh/sort 道具');

  const cfg4 = levelConfig(4);
  let heliUsed = false;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const r = runSingle(cfg4, { policy: 'full', seed, maxSteps: 2000 });
    if (r.toolUses.helicopter > 0) heliUsed = true;
    assert.ok(r.toolUses.helicopter <= POLICY_CONFIG.full.maxHelicopter);
  }
  assert.ok(heliUsed, 'full 策略应尝试使用直升机');
});

test('CLI 参数：关卡范围/策略/默认值/非法参数抛错', () => {
  assert.deepEqual(parseLevelsArg('1-3,5'), [1, 2, 3, 5]);
  assert.deepEqual(parseLevelsArg('2,2,1-1'), [1, 2]);
  assert.throws(() => parseLevelsArg('0-3'));
  assert.throws(() => parseLevelsArg('3-1'));
  assert.throws(() => parseLevelsArg('101'));
  assert.throws(() => parseLevelsArg('abc'));

  const o = parseCliArgs(['--levels', '1-2', '--runs', '2', '--policy', 'free,standard', '--no-report', '--strict']);
  assert.deepEqual(o.policies, ['free', 'standard']);
  assert.equal(o.runs, 2);
  assert.equal(o.noReport, true);
  assert.equal(o.strict, true);
  assert.equal(parseCliArgs([]).policies[0], 'standard');
  assert.equal(parseCliArgs([]).runs, 20);
  assert.equal(parseCliArgs([]).seed, 20261226);
  assert.throws(() => parseCliArgs(['--policy', 'nope']));
  assert.throws(() => parseCliArgs(['--runs', '0']));
});

test('报告结构与文件输出：JSON/MD/CSV/traces 完整，严格模式退出码 0', () => {
  const opts = parseCliArgs(['--levels', '1-2', '--runs', '2', '--policy', 'free,standard', '--trace', 'fail']);
  const report = buildPlaytestReport({ ...opts, levelIds: parseLevelsArg(opts.levelsSpec, 100) });
  assert.equal(report.levels.length, 2);
  assert.equal(report.meta.policies.length, 2);
  assert.equal(report.summary.totalRuns, 2 * 2 * 2);
  assert.equal(report.summary.invariantViolations, 0);
  assert.equal(report.ruleChecks.staticValidation.passed, true);
  assert.equal(report.ruleChecks.illegalOps.failures.length, 0);
  assert.ok(report.ruleChecks.probes.sortNoopWithoutParkedCar === true);
  assert.equal(report.ruleChecks.probes.refreshNoopWithNoSwapRng.changes, 0);
  assert.equal(
    report.ruleChecks.probes.garageStacking.reproduced,
    false,
    '阶段 0 修复后，合成最小关卡连续 tick 不应再叠车'
  );
  assert.ok(report.ruleChecks.probes.garageQueueMismatch.levels >= 0);
  assert.ok(report.ruleChecks.findings.length >= 3, '应生成至少 3 条可疑/体验结论');

  for (const lr of report.levels) {
    assert.ok(lr.stats.totalCars > 0);
    assert.ok(lr.stats.totalRoles > 0);
    for (const p of ['free', 'standard']) {
      const st = lr.policies[p];
      assert.ok(st, `L${lr.levelId} 缺少策略 ${p}`);
      assert.equal(st.runs, 2);
      for (const key of [
        'winRate',
        'avgSteps',
        'medianSteps',
        'minSteps',
        'maxSteps',
        'avgMoves',
        'avgRolesBoardedRatio',
        'avgPeakParked',
        'failReasons',
        'stuckRate',
        'avgUnlockShare',
        'avgUnlockAd',
        'avgRefresh',
        'avgSort',
        'avgHelicopter',
        'avgRevive',
        'samples',
        'runsData',
      ]) {
        assert.ok(key in st, `策略统计缺少字段 ${key}`);
      }
    }
    assert.ok(lr.difficulty.score !== null);
    assert.ok(['S', 'A', 'B', 'C', 'D'].indexOf(lr.difficulty.grade) >= 0);
    assert.deepEqual(lr.invariants.violations, []);
  }
  assert.ok(report.curves.anomalies.some((a) => (a.fromLevel === 1 && a.toLevel === 2) || a.fromLevel === 2));
  assert.ok(report.curves.hardest.length > 0);
  assert.ok(report.curves.easiest.length > 0);

  const md = renderMarkdown(report);
  assert.ok(md.indexOf('每关难度表') >= 0);
  assert.ok(md.indexOf('规则体检结论') >= 0);
  assert.ok(md.indexOf('难度曲线分析') >= 0);
  assert.ok(md.indexOf('复现方式') >= 0);
  const csv = renderCsv(report);
  assert.ok(csv.split('\n')[0].indexOf('standard胜率') >= 0);
  assert.equal(csv.trim().split('\n').length, 3);

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playtest-report-'));
  const out = writeReport(report, outDir);
  assert.ok(fs.existsSync(path.join(outDir, 'report.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'report.md')));
  assert.ok(fs.existsSync(path.join(outDir, 'difficulty.csv')));
  const parsed = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
  assert.equal(parsed.levels.length, 2);
  assert.ok(out.files.length >= 3);

  // CLI 子进程：正常退出码 0 / --strict 无违例退出码 0 / 非法参数非 0
  const cliOut = execFileSync(
    process.execPath,
    [
      '--import',
      './Test/register.mjs',
      'tools/playtest.ts',
      '--levels',
      '1-2',
      '--runs',
      '1',
      '--policy',
      'free,standard',
      '--strict',
      '--no-report',
    ],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 }
  );
  assert.ok(cliOut.indexOf('完成：') >= 0);
  assert.throws(() =>
    execFileSync(process.execPath, ['--import', './Test/register.mjs', 'tools/playtest.ts', '--levels', 'bad'], {
      cwd: ROOT,
      stdio: 'pipe',
    })
  );
});

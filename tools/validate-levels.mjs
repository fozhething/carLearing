// 校验 assets/resources/config/levels.json 的数据合法性与基准统计
// 用法：node tools/validate-levels.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CAR_TYPES = ['Sedan', 'Bus', 'Minivan'];
const CAR_COLORS = ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink', 'Purple', 'Brown'];
const EXPECT = {
  levelCount: 100,
  freeCars: 3947,
  garages: 275,
  garageCars: 5322,
  total: 9269,
  freeTypes: { Sedan: 1864, Minivan: 1396, Bus: 687 },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.resolve(here, '..', 'assets', 'resources', 'config', 'levels.json');
const data = JSON.parse(readFileSync(file, 'utf8'));

const errors = [];
const check = (cond, msg) => { if (!cond) errors.push(msg); };

check(data && typeof data === 'object', '顶层不是对象');
check(data.version === 1, `version 应为 1，实际 ${data.version}`);
check(Array.isArray(data.levels), 'levels 不是数组');
const levels = Array.isArray(data.levels) ? data.levels : [];

let freeCars = 0;
let garages = 0;
let garageCars = 0;
const freeTypes = { Sedan: 0, Bus: 0, Minivan: 0 };

for (let i = 0; i < levels.length; i++) {
  const lv = levels[i];
  check(lv.levelId === i + 1, `第 ${i} 项 levelId 应为 ${i + 1}，实际 ${lv?.levelId}`);
  check(lv.levelId === i + 1 && !Number.isNaN(lv.levelId), `levelId 非法: ${lv.levelId}`);
  check(Array.isArray(lv.cars) && lv.cars.length > 0, `关卡 ${lv.levelId} 无自由车`);
  check(Array.isArray(lv.garages), `关卡 ${lv.levelId} garages 不是数组`);
  for (const c of lv.cars || []) {
    check(CAR_TYPES.includes(c.type), `关卡 ${lv.levelId} 车型非法: ${c.type}`);
    check(CAR_COLORS.includes(c.color), `关卡 ${lv.levelId} 颜色非法: ${c.color}`);
    check(Number.isFinite(c.x) && Number.isFinite(c.z) && Number.isFinite(c.rotY), `关卡 ${lv.levelId} 坐标非有限数`);
    freeCars++;
    if (c.type in freeTypes) freeTypes[c.type]++;
  }
  for (const g of lv.garages || []) {
    garages++;
    check(Number.isFinite(g.x) && Number.isFinite(g.z) && Number.isFinite(g.rotY), `关卡 ${lv.levelId} 车库坐标非有限数`);
    check(Array.isArray(g.cars) && g.cars.length > 0, `关卡 ${lv.levelId} 车库无车`);
    for (const gc of g.cars || []) {
      check(CAR_TYPES.includes(gc.type), `关卡 ${lv.levelId} 车库车型非法: ${gc.type}`);
      check(CAR_COLORS.includes(gc.color), `关卡 ${lv.levelId} 车库颜色非法: ${gc.color}`);
      garageCars++;
    }
  }
}

check(data.levelCount === EXPECT.levelCount, `levelCount 应为 ${EXPECT.levelCount}`);
check(levels.length === EXPECT.levelCount, `关卡数应为 ${EXPECT.levelCount}，实际 ${levels.length}`);
check(freeCars === EXPECT.freeCars, `自由车应为 ${EXPECT.freeCars}，实际 ${freeCars}`);
check(garages === EXPECT.garages, `车库应为 ${EXPECT.garages}，实际 ${garages}`);
check(garageCars === EXPECT.garageCars, `车库内车应为 ${EXPECT.garageCars}，实际 ${garageCars}`);
check(freeCars + garageCars === EXPECT.total, `总数应为 ${EXPECT.total}，实际 ${freeCars + garageCars}`);
for (const [t, n] of Object.entries(EXPECT.freeTypes)) {
  check(freeTypes[t] === n, `自由车 ${t} 应为 ${n}，实际 ${freeTypes[t]}`);
}

console.log(`关卡数: ${levels.length}`);
console.log(`自由车: ${freeCars}（Sedan ${freeTypes.Sedan} / Minivan ${freeTypes.Minivan} / Bus ${freeTypes.Bus}）`);
console.log(`车库: ${garages}`);
console.log(`车库内车: ${garageCars}`);
console.log(`车辆总数: ${freeCars + garageCars}`);

if (errors.length) {
  console.error(`\n校验失败（${errors.length} 项）:`);
  for (const e of errors.slice(0, 20)) console.error(' - ' + e);
  process.exit(1);
}
console.log('\nlevels.json 校验通过');

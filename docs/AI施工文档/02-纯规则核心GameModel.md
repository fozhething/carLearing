# 第 2 次施工：纯规则核心 GameModel

> 所属：`C:/Users/wo/Desktop/学习/车子消消乐（复刻）/AI施工文档/`（共 6 份，本文是第 2 份；其余阶段见同目录）。
> 工程根：`e:\cocos\Cocos Project\移车子消消乐 （复刻）\移车子消消乐（复刻）`
> 前置：第 1 次施工完成且 `npm test` 全绿；本阶段结束后进入第 3 次施工。
>
> **开工提示词（直接发给 AI）**：
> ```
> 读取 C:/Users/wo/Desktop/学习/车子消消乐（复刻）/AI施工文档/02-纯规则核心GameModel.md，执行「第 2 次施工」。约束：只写纯规则与测试，不写视图/UI，不让 GameModel/GameRules import 'cc'；完成后运行 npm test 并汇报修改文件、测试结果与未验证项。
> ```

## 本份文档的全局红线（跨会话必须遵守）

1. 只改本阶段列出的文件/资源；**不改任何 `.prefab` 内容**。唯一允许的场景改动是第 3 次施工把 `Root` 挂到 `Scene` 节点（编辑器手动挂，或用附录 `tools/attach-root.mjs`）。
2. 规则层 `GameModel / GameRules` 是纯 TypeScript，**禁止 `import 'cc'`**；测试目录必须在工程根 `Test/`，绝不放进 `assets/`。
3. 所有按钮都通过代码绑定 `Button.EventType.CLICK`（原预制体 ClickEvent 已清空）；UI/车/角色/车库脚本一律运行时 `addComponent`，不要往预制体里补旧脚本或旧 uuid。
4. 每阶段结束必须：`npm test` 全绿；`npx tsc --noEmit -p tsconfig.json` 中 `assets/` 无新增错误；汇报中如实列出“未在编辑器/真机验证”的项。
5. 若上一阶段未完成或测试不绿，先补齐上一阶段，不要跳到本阶段之后的功能。

## 六次施工导航

### 0.2 六次施工总表

| 次数 | 主题 | 核心交付 | 阶段末验收 |
|---|---|---|---|
| 第 1 次 | 数据恢复、工程骨架与测试底座 | `levels.json`；`core/` 全部基础设施；`platform/` 离线 Mock；`Test/` 运行器与 cc 替身；`package.json` | `npm test` 全绿（约 8 个测试文件） |
| 第 2 次 | 纯规则核心 GameModel | 不 import `cc` 的 `GameModel` + `GameRules`；覆盖阻塞/停车/上车/满车/胜负/车库/道具/复活 | 规则测试全绿（约 30+ 用例） |
| 第 3 次 | UI 框架与页面外壳 | `Root / LayerManager / BaseComp / GameUIConfig / LoadingLayer`；`HomePage / GamePage / 7 个弹窗` 的绑定与流程；Root 挂载到场景 | 编辑器可启动：加载页 → 首页 → 进入 GamePage（显示第 N 关）；UI 测试全绿 |
| 第 4 次 | 3D 棋盘表现层与最小可玩闭环 | `BoardView / CarView / GarageView / RoleView / RoleLine / ParkingsView / Label3D / ToastManager`；射线点击、挪车、上车、离场、胜负演出；接入 GameModel | 编辑器可完整玩第 1 关：点车→停车→上客→满车离场→通关/失败；表现层测试全绿 |
| 第 5 次 | 道具、车位解锁与结算闭环 | 刷新/排序/直升机/复活广告流程；分享/广告解锁车位；关卡进度存档；埋点；完整弹窗闭环 | 从首页开始 → 失败复活/重开/回首页 → 过关下一关全链路测试全绿 |
| 第 6 次 | 打磨、GM 调试与全量验收 | `?gm=1` 调试面板；生命周期/竞态加固；微信分支测试；编辑器验收清单；最终回归 | `npm test` 全部通过；类型检查无 `assets/` 新增错误；逐项填写验收清单 |

## 前置状态（第 1 次施工完成后）

- 已存在：`levels.json`、`core/`（EventManager、GameEvents、StorageManager、UserData、AssetsManager、ConfigLoader、AudioManager）、`platform/`（PlatformManager、AnalyticsMock）、`game/GameTypes.ts`、`GameConstants.ts`、`CarSpecs.ts`、`Test/` 底座与全部第 1 次测试。
- 本阶段只新增/修改：`assets/scripts/game/GameRules.ts`、`assets/scripts/game/GameModel.ts`、`Test/GameRules.test.ts`、`Test/GameModel.test.ts`、以及 `package.json` 的 test 文件列表。
- 请先读 §3.5 的模型契约并逐条实现；任何对 core 既有契约的改动都需要同步更新第 1 次相关测试（原则上不改）。

## 数据契约（本阶段相关）

### 3.1 基础枚举与车型规格（`game/GameTypes.ts`、`game/CarSpecs.ts`、`game/GameConstants.ts`）

```ts
export const CAR_TYPES = ['Sedan', 'Bus', 'Minivan'] as const;
export type CarType = (typeof CAR_TYPES)[number];

export const CAR_COLORS = ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink', 'Purple', 'Brown'] as const;
export type CarColor = (typeof CAR_COLORS)[number];

export interface CarSpec {
  code: number;        // 车型编号：Sedan=0, Bus=1, Minivan=2
  seats: number;       // 4 / 10 / 6
  halfLen: number;     // 1.4 / 2.0 / 1.6
  halfWidth: number;   // 0.6
  prefab: string;      // 'Sedan' | 'Bus' | 'Minivan'
  colliderSize: { x: number; y: number; z: number };
  colliderCenterZ: number;
}

export const CAR_SPECS: Record<CarType, CarSpec> = {
  Sedan:   { code: 0, seats: 4,  halfLen: 1.4, halfWidth: 0.6, prefab: 'Sedan',   colliderSize: { x: 1.2, y: 1, z: 2.8 }, colliderCenterZ: 0.06 },
  Bus:     { code: 1, seats: 10, halfLen: 2.0, halfWidth: 0.6, prefab: 'Bus',     colliderSize: { x: 1.2, y: 1, z: 4.0 }, colliderCenterZ: -0.05 },
  Minivan: { code: 2, seats: 6,  halfLen: 1.6, halfWidth: 0.6, prefab: 'Minivan', colliderSize: { x: 1.2, y: 1, z: 3.2 }, colliderCenterZ: 0.05 },
};
```

```ts
// GameConstants.ts
export const MAX_VISIBLE_ROLES = 31;          // 角色同屏上限
export const PARKING_COUNT = 8;
export const PARKING_UNLOCK: ParkingUnlockType[] = ['free', 'free', 'free', 'free', 'share', 'ad', 'ad', 'vip'];
export const LEVEL_ORIGIN = { x: 0, z: 15 };  // Scene/Levels 的位置；配置坐标是相对 Levels 的 local
// 道路边界（把场景世界坐标换算到 Levels 局部坐标；x 范围 [-10, 10]，z 范围 [3.02, 31.41] 世界）
export const ROAD_BOUNDS = { minX: -10, maxX: 10, minZ: 3.02 - 15, maxZ: 31.41 - 15 };
export const DEFAULT_LEVEL = 1;
export const MAX_LEVEL = 100;
```

- **车头/行驶方向约定**：配置里的 `rotY` 是节点 `_euler.y`（度）。模型内车行驶方向（前向）取局部 **+Z**：
  `dir = (sin(rotY°), cos(rotY°))`（x,z）。（Cocos `node.forward` 为本地 -Z 的世界方向，因此行驶方向取本地 +Z）。
- **车库出车方向**：为节点 `forward`（本地 -Z）：`gDir = (-sin(rotY°), -cos(rotY°))`；出车最终位置 = `(x + gDir.x * 7, z + gDir.z * 7)`，出车后车 `rotY = garage.rotY + 180`（归一到 0..360 均可）。
- **停车位索引与边界**：`ParkingsView` 负责场景车位节点视觉；模型只维护 `parkings[0..7]` 状态。
- **障碍列表**：阻挡判定/车库出车检测只考虑 `car.state ∈ {'board','garage','dispensing'}` 的车（行驶中/已停车/离场中的车视为无碰撞体）。

### 3.2 `levels.json` 与归一化 `LevelConfig`

文件位置：`assets/resources/config/levels.json`，加载路径 `config/levels`。

```json
{
  "version": 1,
  "levelCount": 1,
  "levels": [
    {
      "levelId": 1,
      "cars": [
        { "type": "Sedan", "color": "Blue", "x": 0.413, "z": 2.559, "rotY": 45 },
        { "type": "Sedan", "color": "Green", "x": -1.29, "z": -1.29, "rotY": -135 },
        { "type": "Bus", "color": "Yellow", "x": -2.359, "z": 2.359, "rotY": -45 },
        { "type": "Minivan", "color": "Red", "x": 1.158, "z": -0.446, "rotY": 135 }
      ],
      "garages": []
    }
  ]
}
```

- `x / z` 是相对 `Scene/Levels` 的局部坐标；`rotY` 为 Y 轴旋转角度；`type ∈ CAR_TYPES`；`color ∈ CAR_COLORS`（数据整理时缺省色已落到具体颜色字符串 `Purple`）。
- 车库结构（每关 `garages[]` 一项 = 一个车库及其待出车序列，按数组顺序出车）：

```json
{
  "cars": [
    { "type": "Bus", "color": "Pink" },
    { "type": "Sedan", "color": "White" }
  ]
}
```

- 数据校验规则（`Test/LevelData.test.ts` 直接读取 `assets/resources/config/levels.json` 校验，不依赖引擎）：
  1. 关卡 `levelId` 1..100 连续、无重复；
  2. 所有 `type / color` 在枚举内，`x / z / rotY` 为有限数字；每关至少 1 辆车；
  3. 每个车库 `cars.length > 0`；
  4. 汇总统计与 §1.2 表格完全一致（100 关 / 3947 自由车 / 275 车库 / 5322 车库车 / 9269 总数）。
- 该 JSON 是唯一关卡数据来源：**只读取与校验，不要从任何外部工程、旧项目或其它目录查找/抽取数据**。

- 归一化后的 `LevelConfig`（运行时类型）：

```ts
export interface CarConfig { type: CarType; color: CarColor; x: number; z: number; rotY: number; }
export interface GarageCarConfig { type: CarType; color: CarColor; }
export interface GarageConfig { x: number; z: number; rotY: number; cars: GarageCarConfig[]; }
export interface LevelConfig { levelId: number; cars: CarConfig[]; garages: GarageConfig[]; }
```

### 3.4 事件枚举（`core/GameEvents.ts`）

```ts
export enum GameEvent {
  LEVEL_INIT_DONE = 'LEVEL_INIT_DONE',
  CAR_MOVE_START = 'CAR_MOVE_START',
  CAR_MOVE_BLOCKED = 'CAR_MOVE_BLOCKED',
  CAR_PARKED = 'CAR_PARKED',
  ROLE_BOARDED = 'ROLE_BOARDED',
  CAR_FULL = 'CAR_FULL',
  CAR_EXITED = 'CAR_EXITED',
  PARKING_FREED = 'PARKING_FREED',
  PARKING_UNLOCKED = 'PARKING_UNLOCKED',
  ROLE_QUEUE_CHANGED = 'ROLE_QUEUE_CHANGED',
  GARAGE_DISPENSED = 'GARAGE_DISPENSED',
  GARAGE_EMPTY = 'GARAGE_EMPTY',
  CAR_COLOR_REFRESHED = 'CAR_COLOR_REFRESHED',
  CAR_HELICOPTER_START = 'CAR_HELICOPTER_START',
  LEVEL_WIN = 'LEVEL_WIN',
  LEVEL_FAIL = 'LEVEL_FAIL',
  LEVEL_REVIVE = 'LEVEL_REVIVE',
  LEVEL_RESTART = 'LEVEL_RESTART',
  LEVEL_PROGRESS_CHANGED = 'LEVEL_PROGRESS_CHANGED',
  SETTING_CHANGED = 'SETTING_CHANGED',
}
```

`EventManager` 静态类：`on(event, cb, target)`、`once`、`off`、`targetOff(target)`、`emit(event, ...args)`、`clear()`（测试用）；`emit` 时遍历监听器快照，`once` 先移除再调用。

### 3.5 `GameModel` 公开契约（`game/GameModel.ts`）

```ts
export type ModelStatus = 'idle' | 'playing' | 'win' | 'fail';
export type ParkingUnlockType = 'free' | 'share' | 'ad' | 'vip';
export type ParkingSlotState = 'locked' | 'empty' | 'inuse';
export type CarStateName = 'board' | 'garage' | 'dispensing' | 'moving' | 'parked' | 'exiting' | 'gone';

export interface CarState {
  id: string;              // 自由车 'c0'..'cN'；车库车 'g{garageIndex}_{carIndex}'
  type: CarType;
  color: CarColor;
  x: number; z: number; rotY: number;
  state: CarStateName;
  garageId: string | null; // 车库车所属车库 id，否则 null
  parkingIndex: number;    // -1 或 0..7
  roleNum: number;         // 已上车人数
  capacity: number;        // 由 CAR_SPECS 得
}
export interface GarageState {
  id: string;              // 'g0'..
  x: number; z: number; rotY: number;
  queue: GarageCarConfig[]; // 剩余待出车（不含已出车）
  total: number;           // 初始数量
  remaining: number;       // = queue.length（展示用）
  busy: boolean;           // 正在演出出车，等待 finishDispense
}
export interface ParkingState {
  index: number;
  unlock: ParkingUnlockType;
  state: ParkingSlotState;
  carId: string | null;
  carPending: boolean;     // 已预留（车正在开过来/直升机投放中）
}

export type CarTapResult =
  | { kind: 'ignored' }
  | { kind: 'blocked'; carId: string; hitCarId?: string; pushDistance: number }
  | { kind: 'no-parking'; carId: string }
  | { kind: 'move'; carId: string; slotIndex: number };

export type BoardingResult =
  | { kind: 'none' }
  | { kind: 'wait' }
  | { kind: 'boarded'; carId: string; roleNum: number; capacity: number; full: boolean }
  | { kind: 'fail'; reason: string };

export class GameModel {
  constructor(opts?: { rng?: () => number });
  readonly levelId: number;
  readonly status: ModelStatus;
  readonly isPaused: boolean;
  readonly isSettled: boolean;
  readonly cars: CarState[];         // 包含车库车；离场后 state='gone'
  readonly garages: GarageState[];
  readonly parkings: ParkingState[];
  readonly roleQueue: CarColor[];    // 剩余座位颜色完整序列；[0] 为下一个到上车点的乘客颜色

  initLevel(config: LevelConfig): void;
  getCar(id: string): CarState | undefined;
  getParkingSlotOfCar(id: string): number;   // -1 if not parked

  setPaused(paused: boolean): void;

  handleCarTap(carId: string): CarTapResult;
  finishCarMove(carId: string): boolean;

  tick(dt: number): void;                    // 车库检测与出车
  finishDispense(carId: string): boolean;

  processBoarding(): BoardingResult;
  finishCarExit(carId: string): boolean;

  unlockParking(index: number, method: 'share' | 'ad'): boolean;
  refreshCarColors(): Array<{ carId: string; color: CarColor }>;
  sortRoleQueue(): void;

  canUseHelicopter(): boolean;               // parkings[7].state === 'locked'
  startHelicopter(carId: string): boolean;

  revive(): boolean;                         // fail → playing + sortRoleQueue + emit LEVEL_REVIVE
  settleWin(): { levelId: number } | null;   // 唯一通关结算入口（置 isSettled、emit LEVEL_WIN）
  settleFail(reason: string): boolean;       // playing → fail + emit LEVEL_FAIL
  forceComplete(): void;                     // GM：所有车 gone、roleQueue 清空、status='win'，不置 isSettled
}
```

**模型行为细则（必须逐条实现并用测试固化）：**

1. **`initLevel(config)`**：
   - 清空所有状态；`status='playing'`、`isPaused=false`、`isSettled=false`。
   - 自由车按 `config.cars` 顺序生成 `c0..`（`state='board'`, `parkingIndex=-1`, `roleNum=0`, `capacity=CAR_SPECS[type].seats`）。
   - 车库按 `config.garages` 顺序生成 `g0..`；每个车库的每辆车生成 `g{i}_{j}`（`state='garage'`, `garageId` 对应）。`garage.queue = config.garages[i].cars.slice()`，`total = remaining = queue.length`，`busy=false`。
   - 车位：`unlock = PARKING_UNLOCK[i]`；index 0..3 `state='empty'`，4..7 `state='locked'`；`carId=null, carPending=false`。
   - 乘客队列：按“自由车顺序 + 各车库按配置顺序的车”依次把每辆车的 `color` 重复 `capacity` 遍推入数组 `seatColors`；**`roleQueue = seatColors.slice().reverse()`**（最后一个座位的颜色最先到上车点）。
   - emit `LEVEL_INIT_DONE { levelId, totalCars, totalSeats }`。

2. **`handleCarTap(carId)`**（普通点车）：
   - `status!=='playing' || isPaused || isSettled` → `{kind:'ignored'}`；车不存在或 `state!=='board'` → `ignored`（已停车的车普通点击不响应）。
   - 前向射线：起点 `(car.x, car.z)`，方向 `(sin(rotY°), cos(rotY°))`。
   - 障碍：其他 `state ∈ {'board','garage','dispensing'}` 的车，按 §3.1 碰撞体尺寸（x 宽、z 长、中心 z 偏移）旋转成 2D OBB，求射线最近正交点距离 `tCar`。
   - 道路边界距离 `tRoad`：射线离开 `ROAD_BOUNDS` 矩形的正距离。
   - 若 `tCar` 存在且 `tCar < tRoad` → `{kind:'blocked', carId, hitCarId, pushDistance: Math.max(0, tCar - CAR_SPECS[type].halfLen)}`，emit `CAR_MOVE_BLOCKED`。
   - 否则若没有 `state==='empty'` 的车位 → `{kind:'no-parking', carId}`（不改状态）。
   - 否则取索引最小的空车位 `slotIndex`：`parkings[slotIndex] = {..., state:'inuse', carId, carPending:true}`；`car.state='moving'`、`car.parkingIndex=slotIndex`；emit `CAR_MOVE_START {carId, slotIndex}`；返回 `{kind:'move', carId, slotIndex}`。
   - `finishCarMove(carId)`：仅当 `car.state==='moving' && parking.carId===carId` 时有效：`car.state='parked'`、`parking.carPending=false`，emit `CAR_PARKED {carId, slotIndex}`，返回 true；否则 false（防过期动画回调）。
   - `blocked` 时视图抖动，不改变 model 位置。

3. **`tick(dt)` 车库出车**：
   - 仅 `status==='playing' && !isPaused && !isSettled` 时执行。
   - 对每个 `!busy && queue.length > 0` 的车库：射线起点 `(g.x,g.z)`，方向 `gDir = (-sin(g.rotY°), -cos(g.rotY°))`；对所有 `state ∈ {'board','garage','dispensing'}` 且 `garageId !== g.id` 的车做 OBB 相交，取最近距离 `tHit`；若 `tHit` 不存在或 `tHit > 100` → 道路通畅，出下一辆车：
     - `next = garage.queue.shift()`；`garage.remaining = queue.length`；`garage.busy = true`；创建车 `id = g{garageIndex}_{carIndex}`，`state='dispensing'`，`x = g.x + gDir.x*7`, `z = g.z + gDir.z*7`, `rotY = normalizeDeg(g.rotY + 180)`，`capacity = seats`；加入 `cars`。
     - emit `GARAGE_DISPENSED { garageId, carId, car: 车配置, remaining }`。
   - `finishDispense(carId)`：`car.state==='dispensing'` 时置 `state='board'`、对应 `garage.busy=false`；若该车库 `remaining===0` emit `GARAGE_EMPTY {garageId}`；返回 true；否则 false。
   - 出车动画由视图播放（约 0.5s），结束后调用 `finishDispense`；车库上方数字在 `GARAGE_DISPENSED` 时立即更新为 `remaining`。

4. **`processBoarding()` 乘客上车**（由 `GamePage` 在“队首乘客到达上车点”时调用，逐帧可重复调用）：
   - `status!=='playing' || isPaused || isSettled` → `{kind:'none'}`；`roleQueue.length===0` → `{kind:'none'}`。
   - 取 `frontColor = roleQueue[0]`；在已停车（`state==='parked'`）且 `color===frontColor && roleNum < capacity` 的车中选目标：**优先 `roleNum > 0` 的部分载客车**；同类中取 `parkingIndex` 最小者。
   - 有目标：
     - `car.roleNum += 1`；`roleQueue.shift()`；emit `ROLE_BOARDED {carId, parkingIndex, color, roleNum, capacity, full}`。
     - 若 `roleNum === capacity`：`car.state='exiting'`；释放其车位：`parkings[slotIndex]` 置 `state = slotIndex===7 ? 'locked' : 'empty'`，`carId=null`，`carPending=false`；emit `PARKING_FREED {index: slotIndex, state, vip: slotIndex===7}`；emit `CAR_FULL {carId, parkingIndex}`；返回 `{kind:'boarded', carId, roleNum, capacity, full:true}`。
     - 未满返回 `{kind:'boarded', ..., full:false}`。
   - 无目标：若不存在 `state==='empty'` 的车位 → 调用 `settleFail('no-car-no-slot')`（emit `LEVEL_FAIL`），返回 `{kind:'fail', reason}`；否则返回 `{kind:'wait'}`（等待玩家挪出空位/让车到达）。
   - `finishCarExit(carId)`（由视图离场动画结束后调用）：车 `state==='exiting'` 时置 `state='gone'`，emit `CAR_EXITED {carId}`；随后 `checkWin()`：
     - 全部车 `state==='gone'` 且 `roleQueue.length===0` → `status='win'` 并调用 `settleWin()`；
     - 全部车 `gone` 但队列非空 → `settleFail('no-car')`（理论不会发生）。
   - `settleWin()`：若 `isSettled || status!=='win'` 返回 null；置 `isSettled=true`；emit `LEVEL_WIN {levelId}`；返回 `{levelId}`。
   - `settleFail(reason)`：若 `status!=='playing' || isSettled` 返回 false；`status='fail'`；emit `LEVEL_FAIL {levelId, reason}`；返回 true。（失败不置 `isSettled`，允许复活恢复）
   - `revive()`：仅 `status==='fail'` 时：`status='playing'`、`isPaused=false`、`sortRoleQueue()`，emit `LEVEL_REVIVE {levelId}`，返回 true；否则 false。

5. **车位解锁 `unlockParking(index, method)`**：
   - index 必须 4..6 且 `state==='locked'`；index 4 只接受 `'share'`，5/6 只接受 `'ad'`。
   - 置 `state='empty'`，emit `PARKING_UNLOCKED {index, method}`，返回 true；否则 false。
   - VIP 车位（7）不可通过此方法解锁；只能由 `startHelicopter` 占用；VIP 车满离场后状态回到 `locked`。

6. **刷新道具 `refreshCarColors()`**：
   - 仅对 `state==='board'` 的车，按 `type` 分组；每组把颜色数组用 Fisher–Yates 洗牌（使用注入的 `rng`）后按原顺序赋回（同车型内颜色重排，总座位颜色计数不变，因此 `roleQueue` 不变）。
   - 返回变化的 `[{carId, color}]`；emit `CAR_COLOR_REFRESHED {changes}`。
   - 若某组少于 2 辆则跳过。

7. **排序/复活队列重排 `sortRoleQueue()`**：
   - 收集“已停车且未满”的车的剩余座位颜色 `demand[]`：按车位索引 **从 7 到 0（倒序）** 遍历 `parkings`，对每辆 `state==='parked' && roleNum<capacity` 的车，把 `color` 重复 `capacity - roleNum` 次依次推入 `demand`。
   - 从当前 `roleQueue` 中按多重集扣除 `demand`：`demand` 中每种颜色最多取当前队列中存在的数量（正常不变量下一定够）；剩余颜色按原相对顺序组成 `rest`。
   - 新队列 `roleQueue = demand有效部分.concat(rest)`（保持总颜色计数与总长度不变）。
   - emit `ROLE_QUEUE_CHANGED {queue: roleQueue.slice()}`。（SortPage 与 Revive 共用）

8. **直升机 `canUseHelicopter() / startHelicopter(carId)`**：
   - `canUseHelicopter()` 返回 `parkings[7].state==='locked'`（VIP 车位非 `lock` 状态时提示「VIP车位占用」）。
   - `startHelicopter(carId)`：仅 `status==='playing' && !isPaused && !isSettled && parkings[7].state==='locked'`；目标车 `state ∈ {'board','parked'}`。若车已在其他车位 `oldIdx ∈ 0..6`：释放旧车位（`state='empty', carId=null, carPending=false`；emit `PARKING_FREED {index:oldIdx, state:'empty', vip:false}`）。置 `parkings[7] = {index:7, unlock:'vip', state:'inuse', carId, carPending:true}`；`car.state='moving'`、`car.parkingIndex=7`；emit `CAR_HELICOPTER_START {carId, slotIndex:7}`；返回 true。否则 false。
   - 落地由视图调用 `finishCarMove(carId)` 完成；之后与普通已停车一致可上客、可满载离场。

9. **暂停 `setPaused(v)`**：更新 `isPaused`；不改变 `status`；`tick / processBoarding / handleCarTap` 在 paused 下不产生状态变化（`startHelicopter` 也要求未暂停）。

10. **GM `forceComplete()`**：把所有车置 `gone`、`roleQueue` 清空、车位清空（保留状态语义）、`status='win'`，**不置 `isSettled`**、不发 `LEVEL_WIN`；随后 GM 调用 `settleWin()` 走正常结算。

## 关键规则与流程速查

## 6. 关键规则/流程速查（施工时对照）

1. **胜利**：所有车 `gone` 且 `roleQueue` 为空 → `finishCarExit` 内部置 `status='win'` + `settleWin()` → `LEVEL_WIN` → `UserData.completeLevel` → `SuccessPage`。
2. **失败**：队首乘客无同色可上且无 `empty` 车位 → `settleFail` → `LEVEL_FAIL` → `RevivePage`；若玩家关闭 RevivePage → `FailPage`。
3. **复活**：广告成功 → `model.revive()` → `sortRoleQueue()`（按车位 7→0 收集剩余座位颜色前置到队列首，保持总颜色计数）→ `LEVEL_REVIVE` → 关闭 RevivePage，继续。
4. **排序**：与复活的队列重排同一算法（`sortRoleQueue`）。
5. **刷新**：只洗 `state==='board'` 且按车型分组；座位颜色总数不变，队列不变。
6. **VIP**：初始 locked；`vipClick` 只有 locked 才可进入选车；广告成功 → `beginChooseVipTarget` 显示 chooseTip 并保持暂停；点车 → `startHelicopter` → 动画 → `finishCarMove` 变 parked（slot 7 inuse）；车满离场后 slot 7 回 locked；VIP 被占时 toast「VIP车位占用」。
7. **车位解锁**：4=分享，5/6=广告；仅对 `locked` 生效；成功后 `empty`，可被 `handleCarTap` 选中。
8. **车库**：`tick` 每帧检查；`busy` 期间只等待 `finishDispense`；出车位置/朝向按 §3.1；数字在 `GARAGE_DISPENSED` 时显示 `remaining`。
9. **暂停**：打开设置/刷新/排序/VIP 弹窗时 `setPaused(true)`，关闭/使用成功恢复；错误/失败路径正确恢复；结算后不恢复（`status` 非 playing 已阻断）。

---

## 测试体系（延续第 1 次，只增不改语义）

## 4. 测试体系骨架（第 1 次施工建立，后续阶段只增不改语义）

### 4.1 运行方式

- 测试目录放在工程根 `Test/`，**绝不放在 `assets/` 下**。
- `package.json`：

```json
{
  "scripts": {
    "test": "node --import ./Test/register.mjs --test Test/ConfigLoader.test.ts Test/EventManager.test.ts Test/StorageManager.test.ts Test/UserData.test.ts Test/AssetsManager.test.ts Test/AudioManager.test.ts Test/PlatformManager.test.ts Test/AnalyticsMock.test.ts"
  },
  "devDependencies": {
    "@types/node": "^24.0.0",
    "typescript": "^5.9.0"
  }
}
```

> 每次完工把新测试文件加入 `test` 脚本的显式列表（Windows 下最稳）。执行 `npm install` 安装 devDependencies（typescript、@types/node；若离线，优先使用本机已有 npm 缓存）。

- `Test/register.mjs` 实现思路：`registerHooks`：`'cc'` → `Test/mocks/cc.mjs`；无扩展名相对导入补 `.ts`；`.ts` 用 `typescript.transpileModule`（`target ES2022`、`module ESNext`、`experimentalDecorators: true`、`useDefineForClassFields: false`）。
- 类型检查：`npx tsc --noEmit -p tsconfig.json`（会包含 Cocos 生成的声明与 Test 配置噪音；**验收只看 `assets/` 下新增错误为 0**，过滤 `Test/` 的 `node:*` 告警）。

### 4.2 `Test/mocks/cc.mjs` 必须覆盖且“语义正确”

`Test/mocks/cc.mjs` 必须覆盖以下 Cocos API（语义正确，不能是空函数）：

| 模块/API | 最低语义要求 |
|---|---|
| `_decorator` | `ccclass`、`property`、`executeInEditMode` 装饰器可接收 `@property(...)` / `@property` 并原样返回类/属性 |
| `Node` | `_name/_parent/_children/_active/_components/_lpos/_lrot/_euler/_scale`；`addChild/removeFromParent/removeAllChildren/destroyAllChildren/destroy/setParent(node, keepWorld?)`；`getChildByName/getChildByPath/find`；`getPosition/setPosition/getWorldPosition/setWorldPosition/setRotationFromEuler/getWorldRotation`；`forward` getter/setter（本地 -Z 的世界向量，setter 设置旋转）；`scale`（Vec3，`clone`）；`active`/`activeInHierarchy`/`isValid`；`on/off/emit`（支持事件名 + target）；`addComponent(CompClass)` **立即调用一次 `onLoad()`**（带幂等标记）；`getComponent/getComponentsInChildren/addComponent(Node 事件)`. `destroy()` 后组件 `node = null`（模拟真实引擎，用于暴露缓存崩溃） |
| 组件基类 | `Component` 带 `node`、`isValid`、`scheduleOnce`、`update/lateUpdate` 由测试或帧驱动手动调用、`getComponent` 转发 |
| `Vec2/Vec3/Quat/Color/Rect/Size` | 数值运算：`clone/add/subtract/multiplyScalar/length/normalize/add3f` 等模型/动画常用 |
| `UITransform` | `setContentSize/getContentSize`、`contentSize`、`getBoundingBoxToWorld`、`convertToNodeSpaceAR`（按父链累积平移缩放） |
| `Label`/`Sprite`/`Button`/`Widget`/`ProgressBar`/`Layout`/`BlockInputEvents` | `Label.string`；`Button.EventType.CLICK` 常量；Button 节点可在测试里 `emit(Button.EventType.CLICK)` 触发绑定；`Sprite.color`、`Sprite.spriteFrame` 可有可无 |
| `Animation` / `SkeletalAnimation` | `play(name)` 记录 `playCalls` 与当前动画名；`stop()`；`once(type, cb)` 可选；`SkeletalAnimation` 需存在并被 `getComponent(SkeletalAnimation)` 找到 |
| `SkinnedMeshRenderer` / `MeshRenderer` | `setSharedMaterial(mat, idx)` 记录设置过的材质；`getMaterialInstance(0)` 返回 `{ setProperty }` 供 Label3D 用；`sharedMaterial` |
| `AudioSource` / `AudioClip` | `clip/loop/volume/play/pause/stop/playOneShot(clip, volume)`；记录 `playCalls/oneShotCalls` |
| `Prefab` / `instantiate` | `instantiate(prefab)` 深克隆 mock 节点树（返回可挂载节点）；`new Prefab()` 可携带模板工厂 |
| `tween` / `Tween` | `tween(target).to(duration, props, opts).delay(t).call(cb).start().stop()`；**同步**应用 props（含 `position/worldPosition/scale/forward` 等），有 `onUpdate` 时按中点/终点调用；调用 `call` 回调（测试可覆盖为异步/受控模式，便于验证竞态守卫） |
| `input/Input/EventTouch/EventMouse` | `Input.EventType.TOUCH_START` 等常量；`EventTouch.getLocationX/getLocationY/getUILocation` |
| `Camera` | `screenPointToRay(x, y, ray)` 输出可配置的射线（测试通过 helper 设默认结果） |
| `geometry` / `PhysicsSystem` | `geometry.Ray`；`PhysicsSystem.instance.raycastClosest(ray, mask, maxDistance, query)`：测试可排队注入 `{hit, collider, hitPoint, distance}`，`raycastClosestResult` 返回最后一次结果；未注入时 `false` |
| `assetManager` / `resources` | `assetManager.loadBundle(name, cb)` 由测试 `installDefaultBundleLoader` 提供 mock bundle；`bundle.load(path, Type, cb)` 返回 helper 里注册的预制体/Json/音频/材质；`resources.load('config/levels', JsonAsset, cb)` 返回测试关卡的 `JsonAsset({json})` |
| `sys` / `sys.localStorage` | 内存 Map；`resetMock()` 清空；`sys.platform`、`sys.isNative` 可设 |
| `find` | 按 `A/B/C` 路径从 mock 场景根搜索 |
| `director`/`game`/`isValid` | 最小实现即可 |
| `CCString/CCInteger/Enum` 等 | 如代码使用装饰器参数则提供对应函数/对象 |

### 4.3 `Test/helpers.ts` 必须提供

- `getMock() / resetMock()`：拿到 mock 模块并重置静态状态（含 `PhysicsSystem` 队列、`Date.now`/`Math.random` 恢复）。
- `installDefaultBundleLoader({ levels?, overrides?, omitPrefabs?, delay? })`：为 `Audio`、`UI`、`CarColorsCars`、`CarColorsCharacter`、`resources` 注册默认资源工厂：
  - UI 预制体：按 §1.5 真实节点路径构造 mock 节点树（`HomePage` 含 `Button`、`btn_setting`；`GamePage` 含 4 个按钮、`leveltext`、`chooseTip`；各弹窗含对应按钮与 `Label`；按钮节点带 `Button` 组件）。
  - 车预制体：按 §1.6 构造 `Meshs/<8色>/top`、`Seets`（座位数对应）、`arrow`、`RigidBody`、`BoxCollider`。
  - `carbox`：`mesh`、`cars`（8 个占位车）、`tips/num`（带 `MeshRenderer`）。
  - `character_man`：root 带 `SkeletalAnimation`、子节点 `Character_Man` 带 `SkinnedMeshRenderer`。
  - 音频/材质/关卡 JSON：可用占位对象。
- `makeScene()`：构造与本游戏场景同构的 mock 节点树：`Scene/Levels`、`Scene/Roles`、`Scene/Parkings`（8 个 slot，含 `sprite/park-001` 与锁覆盖节点）、`Scene/grounds/physicRood*/leftPoint|rightPoint`、`Scene/helicopterPoint/helicopter`、`UI/Normal`、`UI/BundleLoading/ProgressBar|Text`、`UI/ToastSysterm/ToastItem/bg/Label`、`Main Camera`。
- `makeSmallLevel(id)`：少量车（位置分散，避免重叠遮挡）、可带车库的最小 `LevelConfig`。
- 事件辅助：`tapButton(node)`、`makeTouchEvent(x,y)`、`flushPromises()`、`waitFor(pred)`。
- 测试隔离模板：`beforeEach` 重置 mock/loader/scene、清 `LayerManager.resetForTest()`、`EventManager.clear()`、`GamePage.current = null`、`UserData.resetForTest()`、`delete globalThis.wx`；`afterEach` 恢复 `console.log/Date.now/Math.random`。

### 4.4 测试文件规划（按阶段新增）

| 阶段 | 新增测试文件 | 关注点 |
|---|---|---|
| 第 1 次 | `LevelData.test.ts`、`ConfigLoader.test.ts`、`EventManager.test.ts`、`StorageManager.test.ts`、`UserData.test.ts`、`AssetsManager.test.ts`、`AudioManager.test.ts`、`PlatformManager.test.ts`、`AnalyticsMock.test.ts` | 数据统计/合法性；配置归一化；事件 on/once/off/targetOff；存储优先级；进度与设置；bundle/资源缓存与错误；音频过滤；Mock 广告成功/失败 |
| 第 2 次 | `GameRules.test.ts`、`GameModel.test.ts` | 射线 vs OBB、道路距离；初始化队列顺序；阻塞/无车位/挪车/停车；上车优先规则、满车释放车位、胜负、失败复活；车库连续出车与 `busy` 门闩；刷新只洗同车型；排序/复活队列多重集不变；直升机；车位解锁；结算唯一入口与 `forceComplete` |
| 第 3 次 | `LayerManager.test.ts`、`LoadingLayer.test.ts`、`Root.test.ts`、`HomePage.test.ts`、`GamePage.ui.test.ts`、`UIButtons.test.ts` | 四层容器、复用/去重/关闭幂等、参数传递；Root 启动顺序与进度；HomePage 按钮；GamePage 文本/按钮回调打桩；9 个页面/弹窗的按钮路径存在且绑定正确 |
| 第 4 次 | `BoardView.test.ts`、`CarView.test.ts`、`GarageView.test.ts`、`RoleView.test.ts`、`RoleLine.test.ts`、`ParkingsView.test.ts`、`Label3D.test.ts`、`GamePlay.test.ts` | 真实事件路径（TOUCH_START→射线→回调）；车色切换节点 active；座位入座；抖动/移动/离场 tween 回调；车库出车动画与 finishDispense；Role 走位与到达回调；车位状态；整局模拟（确定性 rng）从开局到 win/fail；过期动画回调不破坏状态 |
| 第 5 次 | `Popups.test.ts`、`ToolsFlow.test.ts`、`PlatformWechat.test.ts`、`Progress.test.ts`、`EndToEnd.test.ts` | 设置页文案/颜色/暂停恢复/重开；成功页下一关/返回；失败页重玩/返回；复活广告成功/失败/关闭；三个工具页广告成功/失败/关闭；车位分享/广告解锁成功/失败；存档推进；埋点日志（对象参数 JSON 序列化断言）；整局失败→复活→通关 |
| 第 6 次 | `GMLayer.test.ts`（如实现 GM）、补充回归用例 | `?gm=1` 打开一次；加体力不适用（本游戏无体力，GM 只做跳关/直接通关/清空队列等）；所有历史缺陷回归 |

---

## 本阶段施工任务

### 第 2 次施工：纯规则核心 GameModel

**目标**：完成全部玩法规则的无头状态机，后续视图只负责“把模型结果演出来”。

**交付文件**

- `assets/scripts/game/GameRules.ts`
- `assets/scripts/game/GameModel.ts`
- `Test/GameRules.test.ts`、`Test/GameModel.test.ts`

**实施步骤**

1. `GameRules.ts` 纯函数：
   - `carForward(rotY): {x,z}`（`sin,cos`，转弧度）；
   - `garageForward(rotY): {x,z}`（`-sin,-cos`）；
   - `rayVsObb(ox,oz,dx,dz,box): number|null`：box 中心 `(x,z)`、半宽 `halfWidth`、半长 `halfLen`、朝向 `rotY`、中心沿局部 z 偏移 `colliderCenterZ`；实现射线与 2D 旋转矩形（Slab/分离轴均可），只接受 `t >= 0`；返回最近正交点距离。
   - `rayToBounds(ox,oz,dx,dz,bounds): number`：射线离开矩形（内部出发）的正距离；起点在边界外时返回 0 或最大边界距离（文档约定：只用于场内车，起点都在矩形内）。
   - `shuffleInPlace(arr, rng)`（Fisher–Yates）。
   - `normalizeDeg(deg)` → `[0,360)`。
2. `GameModel.ts` 严格按 §3.5 实现所有字段/方法/事件与细则；禁止引入 `cc`（用 grep 校验 `assets/scripts/game/GameModel.ts` 与 `GameRules.ts` 不含 `from 'cc'`）。
   - 构造参数 `rng` 默认 `Math.random`，测试传入确定性序列。
   - 所有外部可变状态通过只读 getter 暴露（内部 `_cars / _garages / _parkings / _roleQueue`）；`roleQueue` getter 返回当前数组引用或副本均可，但测试不直接改它。
   - 事件发射统一用 `EventManager.emit(GameEvent.X, payload)`；payload 字段与 §3.5 一致。
3. 测试（覆盖至少以下场景，建议 30+ 用例）：
   - **初始化**：1 号关（4 车）生成 4 车、0 车库、0..3 empty、4..7 locked；角色队列顺序（`seatColors.reverse()`）与总长度 = 总座位；带车库关：车库车在 `cars` 中且 `state='garage'`、角色队列含车库车座位；重复 `initLevel` 完全重置。
   - **阻塞与挪车**：给两辆同向重叠车做阻挡（含不同车型半长/宽度、旋转 45° 用例）；blocked 时状态不变并返回 `pushDistance`；被挡住的车即使有空位也 blocked；畅通车 `move` 占最小 index 空位、车位变 inuse/pending、`finishCarMove` 转 parked；`finishCarMove` 幂等/过期返回 false；无空位返回 no-parking；停车位 4..7 未解锁时不参与分配；全部 parked 占用时 no-parking。
   - **上车**：优先 `roleNum>0` 的同色车；同色两辆都空时取最小停车位；不同色不上车；上车后 `roleQueue.shift()`；坐满时车变 exiting、车位释放（普通→empty；VIP→locked）、emit `PARKING_FREED`+`CAR_FULL`；未满不释放。
   - **失败**：队首颜色无匹配且无 empty 车位 → `fail`、`status='fail'`、emit `LEVEL_FAIL`；有 empty 车位但无匹配 → `wait` 不失败；`revive()` 成功回 playing 并重排队列；连续调用 settleFail 幂等。
   - **胜利**：所有车 `finishCarExit` 后且队列空触发 win + `LEVEL_WIN`；还有车/队列未空不触发；`settleWin` 只结算一次（`isSettled`）；`forceComplete` 后 `status='win'` 但 `isSettled=false`，再 `settleWin` 才 emit `LEVEL_WIN`。
   - **车库**：无阻挡时 `tick` 出第一辆：`remaining--`、新建车 `state='dispensing'` 位置/朝向正确、`garage.busy=true`；busy 时 tick 不再出车；`finishDispense` 后 state='board'、busy=false、可出下一辆；全部出完后 emit `GARAGE_EMPTY`；前方有 board 车挡住时不出车；不同朝向车库出车方向正确。
   - **刷新**：同车型颜色被重排且多重集不变；不同车型互不混洗；parked/garage 车不变；1 辆时无变化；注入 rng 可预期结果。
   - **排序/复活**：有 parked 未满车时，`sortRoleQueue` 后队列前缀 = 按车位 7→0 收集的剩余座位颜色（且总计数不变）；无可满足时保持总长度不变；`revive()` 内部调用 sort 并 emit `LEVEL_REVIVE`。
   - **直升机**：VIP 锁定时可起飞；VIP 已占返回 false；从 board 起飞落到 parked；从其他车位起飞释放旧车位；全流程到上客/满车离场后 VIP 回 locked。
   - **车位解锁**：index4 只接受 share、5/6 只接受 ad；重复解锁 false；解锁后可作为空位分配。
   - **暂停**：paused 时 handleCarTap/tick/processBoarding 不改变状态；恢复后正常。
   - **事件**：各操作 emit 的事件名/payload 断言（用 `EventManager.on` 收集）。
4. `npm test` 全绿。

**验收标准（第 2 次）**：`grep -n "from 'cc'" assets/scripts/game/GameModel.ts assets/scripts/game/GameRules.ts` 无输出；规则测试全绿；测试只依赖 `Test/mocks/cc.mjs` 中无引擎物理（规则为纯数学）。

**本阶段不要做**：不写视图/页面；不改 core 既有契约。

---

## 踩坑速查

## 7. 踩坑速查（本项目 + 参考资料映射）

| 现象/风险 | 原因 | 处理 |
|---|---|---|
| 关卡颜色错误或全紫 | 试图从清理后的关卡 prefab 反推车色（字段已删） | 直接读取 `assets/resources/config/levels.json`（已备好的唯一数据源）；`LevelData.test.ts` 校验统计 |
| 缺脚本/点击没反应 | 预制体 ClickEvent 已清空，旧脚本组件已清 | 所有按钮代码绑定；UI 脚本运行时 `addComponent`；不要找回旧 uuid |
| 游戏完全不启动 | 场景无任何脚本 | 第 3 次把 `Root` 挂到场景 `Scene` 节点（手动或 `tools/attach-root.mjs`） |
| 找不到车/角色/车库预制体 | 在预制体 bundle 外，无法按路径加载 | `CarColorsCars.meta` 设 `isBundle:true`；角色材质移入 `CarColorsCharacter` bundle |
| 车库数字不显示 | `tips/num` 原 Label3D 脚本已删 | 运行时 `addComponent(Label3D)`（第 4 次实现最小重写） |
| 点击车后 `Cannot read properties of null (reading 'isValid')` | 车离场销毁后 `component.node === null` 仍被缓存数组访问 | 所有缓存的 `CarView/RoleView` 访问前判 `node && node.isValid` |
| 动画回调覆盖新关卡状态 | 重开/切关时旧 tween 回调晚到 | `_enterToken` + 模型状态校验（`car.state === 'moving'` 等）+ `this.isValid` |
| 满车后重复离场/重复结算 | 事件 + 返回值两处触发 | 约定“事件只改槽位视觉，表演由 `onRoleReady` 返回值驱动”；`settleWin` 唯一入口 + `isSettled` |
| 失败时两个弹窗重叠 | RevivePage/FailPage 与工具弹窗叠加 | 打开结算弹窗前 `LayerManager.close` 关闭冲突弹窗（幂等） |
| 测试里点击车没命中 | mock Camera/PhysicsSystem 未注入射线结果，或位置重叠 | helper 注入 raycast 结果队列；测试车位置分散 |
| 测试里 `-0 vs 0` | clamp 计算结果 | 模型/视图边界值 `|| 0` 归一化 |
| 测试日志断言失败 | 捕获对象变 `[object Object]` | 测试捕获 `console.log` 时对象用 `JSON.stringify` |
| mock 中 `addComponent` 不触发 `onLoad` | 替身偷懒 | 按 §4.2 立即调一次 `onLoad`，组件 onLoad 幂等 |
| 测试坐标/动画不生效 | tween mock 不应用属性/不调 `onUpdate`/`call` | mock tween 按 §4.2 语义实现；可切换受控异步模式测竞态 |
| 把测试放进 assets 导致编辑器编译失败 | Cocos 编译 assets 下全部 ts | `Test/` 永远放工程根目录 |
| `GameModel` 引入 `cc` 导致无法无头测试/耦合 | 偷懒在规则里操作节点/物理 | 规则层纯 TS；射线/OBB/边界用 `GameRules` 纯数学；`grep "from 'cc'"` 校验 |
| 刷新道具后队列/座位数错乱 | 只改部分车或跨车型洗牌 | 仅 `state==='board'` 按 `type` 分组洗牌；同车型座位数相同保证总数不变 |
| 复活/排序后总颜色数变了 | 只重排可见队首 31 个 | 模型维护完整 `roleQueue`；按多重集扣除 `demand` 再拼接，保持总计数不变 |
| 车库一次放多辆 | 没有 `busy` 门闩 | `tick` 出车后 `busy=true`，视图动画结束调用 `finishDispense` 才解锁 |
| 暂停/选直升机输入冲突 | guard 把选车点击也拦了 | `setInteractionGuard` 放行 `_choosingVip` 选车；普通暂停拦截；点车位在选择模式忽略 |
| 微信测试污染 | 全局 `wx`/`console`/`Date.now` 未复原 | `beforeEach/afterEach` 清理并恢复（见 §4.3） |

---

## 收工报告模板

## 附录 D：每阶段收工报告模板

```text
阶段：第 N 次施工 — <主题>
完成内容：
- <文件/功能清单>
未完成 / 偏离：
- <如实列出>
测试：
- npm test：X 文件 / Y 用例，全部通过（或失败项）
- tsc --noEmit：assets/ 新增错误 0
未验证（仅编辑器/真机）：
- <列出>
下一步（第 N+1 次）建议从：<具体任务>
```

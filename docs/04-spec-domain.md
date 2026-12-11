# SPEC · 域函数

| 项 | 值 |
|---|---|
| 版本 | v0.1-draft |
| 状态 | 待逐行审查 |
| 包 | `packages/domain` |
| 上游 | `01-prd.md` §5 / §6.5 / §6.6、`01-poc/01-warmth-calibration.md` |

> 本文是实现依据。函数签名、边界下标、错误取值都以本文为准。
> **所有函数都是纯函数**：无 IO、无框架、无 `Date.now`、无 `Math.random`。时间与随机必须由调用方注入。

---

## 1. 包结构与硬约束

```
packages/domain/src/
├─ index.ts
├─ errors.ts          DomainError
├─ warmth/
│  ├─ bands.ts        bandOf / outdoorRange
│  ├─ indoor.ts       indoorMid / indoorRange / indoorMidNoSit
│  ├─ mode.ts         decideMode / adjustOutdoorTemp
│  ├─ score.ts        computeWarmth
│  └─ delta.ts        outerTargetDelta
├─ dish/
│  ├─ eligible.ts     isDishAllowed
│  ├─ prune.ts        pruneTree
│  ├─ resolve.ts      resolveStep
│  └─ candidates.ts   rankCandidates
└─ outfit/
   ├─ check.ts        checkTemplate
   ├─ score.ts        scoreTemplate
   ├─ substitute.ts   expandSubstitutions
   └─ compose.ts      composeOutfits
```

### 1.1 禁止清单（CI 用 ESLint 判定）

| 禁止 | 原因 |
|---|---|
| `import` 任何 `vue` / `fastify` / `axios` / `node:*` | ADR-2 |
| `Date.now()` / `new Date()` 无参 | 不可复现 |
| `Math.random()` | 不可复现 |
| `throw` 处理用户输入错误 | 用户输入错误要返回结果对象，不中断流程（见 §2.2） |
| 读写 `localStorage` / `process.env` | 副作用 |

`errors.ts` 里的 `DomainError` 只用于**编程错误**（如引用了不存在的 item id），不用于用户输入。

---

## 2. 通用约定

### 2.1 数值约定

| 项 | 约定 |
|---|---|
| 温度 | 摄氏，`number`，允许小数；比较不做四舍五入 |
| 保暖分 | `number`，0–26，允许一位小数 |
| 区间 | `[lo, hi]` 闭区间，两端都可取等号 |
| 温度带 | 左闭右开，见 §3.1 |

### 2.2 结果对象

规则检查不抛错，返回：

```ts
interface RuleResult {
  ok: boolean
  failures: RuleId[]        // 空数组表示通过
  warmth: { inner: number; outer: number; total: number }
}

type RuleId = 'H1'|'H2'|'H3'|'H4'|'H5'|'H6'|'H7'|'H8'|'H9'|'H10'
            |'H11'|'H12'|'H13'|'H14'|'H15'
```

`RuleId` 与 PRD §6.6 的编号逐字对应，**不允许在代码里另起名字**。

### 2.3 稳定随机

`Math.random` 被禁，平手打散用确定性哈希：

```ts
hashUnit(seed: string): number   // → [0, 1)
// FNV-1a 32bit，结果 / 2^32
```

同一天同一输入必得同一结果；跨天由 `seed` 中带日期实现变化。

### 2.4 注入参数

所有需要"当前时间"的函数，签名里带 `now: number`（毫秒时间戳）。所有需要随机的地方带 `seed: string`。

---

## 3. `warmth/`

### 3.1 `bandOf`

```ts
function bandOf(t: number): Band
```

| 输入 `t` | 输出 |
|---|---|
| `t ≥ 30` | `T1` |
| `24 ≤ t < 30` | `T2` |
| `18 ≤ t < 24` | `T3` |
| `12 ≤ t < 18` | `T4` |
| `6 ≤ t < 12` | `T5` |
| `0 ≤ t < 6` | `T6` |
| `−8 ≤ t < 0` | `T7` |
| `t < −8` | `T8` |

**边界用例（必须测）**：`30→T1`、`29.9→T2`、`24→T2`、`23.9→T3`、`18→T3`、`17.9→T4`、`12→T4`、`11.9→T5`、`6→T5`、`5.9→T6`、`0→T6`、`−0.1→T7`、`−8→T7`、`−8.1→T8`。

> 注意 `0` 归 `T6` 不是 `T7`——这是左闭右开的直接结果，实现时最容易写反。

### 3.2 `outdoorRange`

```ts
function outdoorRange(band: Band, cold: ColdTolerance): [number, number]
```

| band | 基准区间 |
|---|---|
| T1 | [0, 5] |
| T2 | [2, 7] |
| T3 | [4, 8] |
| T4 | [6, 10] |
| T5 | [8, 13] |
| T6 | [10, 16] |
| T7 | [13, 20] |
| T8 | [17, 26] |

偏移：`怕冷 → 两端 +1`；`怕热 → 两端 −1`；`正常 → 不变`。

**下界钳位到 0**：`T1` + 怕热 → `[-1, 4]` 必须返回 `[0, 4]`。负的保暖需求无意义。

### 3.3 `indoorMid`

```ts
function indoorMid(tIn: number, cold: ColdTolerance): number
```

```
t   = clamp(tIn, 16, 28)
mid = 6.5 − 0.5 × (t − 21)        // 已含"久坐 +1"
mid += cold === '怕冷' ? 1 : cold === '怕热' ? −1 : 0
return mid
```

| `tIn` | 正常 | 怕冷 | 怕热 |
|---|---|---|---|
| 18 | 8.0 | 9.0 | 7.0 |
| 21 | 6.5 | 7.5 | 5.5 |
| 25 | 4.5 | 5.5 | 3.5 |

### 3.4 `indoorRange`

```ts
function indoorRange(tIn: number, cold: ColdTolerance, commute: Commute): [number, number]
```

```
mid = indoorMid(tIn, cold)
if (commute === '骑行') mid -= 1        // 运动产热，P0 发现 F6
return [mid − 1.5, mid + 1.5]
```

**骑行减 1 的理由**：骑行 20 分钟会产热，内搭应按更薄一档配。这不是体感温度修正（那在 §3.5），是对"内搭需求"的独立下调。

### 3.5 `indoorMidNoSit`

```ts
function indoorMidNoSit(tIn: number): number
```

```
t   = clamp(tIn, 16, 28)
return 5.5 − 0.5 × (t − 21)
```

**只用于计算外套差额 `Δ`。** 不含久坐 +1，不含怕冷怕热（这两项在 `W_out` 与 `W_in` 上同向偏移，做差时抵消）。

> 这是 P0 发现 F4 的修复：如果拿含久坐补偿的 `indoorMid` 去算差额，`Δ` 会偏小，15°C 这种小温差就会算不出外套。

### 3.6 `adjustOutdoorTemp`

```ts
function adjustOutdoorTemp(tOut: number, commute: Commute): number
```

| 通勤 | 修正 |
|---|---|
| 骑行 | −3 |
| 步行 | −1 |
| 公交地铁 | +1 |
| 开车 | +2 |

结果不钳位（可能低于 −20）。

### 3.7 `decideMode`

```ts
function decideMode(tOutEff: number, tIn: number): SeasonMode
```

```
d = tOutEff − tIn
d < −2        → '冬季'
d >  2        → '夏季'
−2 ≤ d ≤ 2    → '单层'
```

**边界**：`d = −2` → 单层；`d = 2` → 单层；`d = −2.1` → 冬季；`d = 2.1` → 夏季。

### 3.8 `computeWarmth`

```ts
function computeWarmth(
  tpl: OutfitTemplate,
  items: ReadonlyMap<string, Item>,
): { inner: number; outer: number; total: number }
```

```
inner = items[tpl.inner[0]].warmth
      + items[tpl.inner[1]].warmth
      + items[tpl.inner[2]].warmth
outer = tpl.outer ? items[tpl.outer].warmth : 0
total = inner + outer
```

| 条件 | 行为 |
|---|---|
| 任一 id 不在 `items` 中 | `throw new DomainError('MISSING_ITEM', id)` |
| `tpl.inner` 长度 ≠ 3 | `throw new DomainError('BAD_TEMPLATE', tpl.id)` |
| `tpl.outer` 非空但 item 的 `role` 不属于外层 | `throw new DomainError('BAD_ROLE', id)` |

这些是**编程/数据错误**，不是用户输入，所以抛错。构建期校验（data-model V8）应保证运行时永不触发。

### 3.9 `outerTargetDelta`

```ts
function outerTargetDelta(band: Band, tIn: number): number
```

```
outMid = (outdoorRange(band,'正常')[0] + outdoorRange(band,'正常')[1]) / 2
return outMid − indoorMidNoSit(tIn)
```

示例：`band=T7`（[13,20]，mid 16.5），`tIn=21`（noSit 5.5）→ `Δ = 11.0`。

---

## 4. `dish/`

### 4.1 `isDishAllowed`

```ts
function isDishAllowed(dish: Dish, userTags: DietTag[]): boolean
```

**这是最容易实现错的一个函数。** `DietTag` 有两种语义：

| 类型 | 取值 | 用户选中意味着 |
|---|---|---|
| **要求型** | `素食`、`清真` | 菜品**必须**带这个标签 |
| **排除型** | `辣`、`牛羊肉`、`海鲜`、`内脏`、`香菜` | 菜品**不得**带这个标签 |

```
for tag in userTags:
  if tag in 要求型:
      if tag ∉ dish.dietTags → return false
  else:
      if tag ∈ dish.dietTags → return false
return true
```

| 用例 | 期望 |
|---|---|
| dish `{dietTags:['素食']}`，user `['素食']` | ✅ 允许 |
| dish `{dietTags:['辣','清真']}`，user `['素食']` | ❌ 拒绝（无素食标签） |
| dish `{dietTags:['辣']}`，user `['辣']` | ❌ 拒绝 |
| dish `{dietTags:[]}`，user `[]` | ✅ 允许 |
| dish `{dietTags:['牛羊肉']}`，user `['清真']` | ❌ 拒绝（无清真标签，宁可错杀） |

> 最后一条是保守策略：**清真不是"不含猪肉"的等价物**，标签不全的菜一律不放行。

### 4.2 `pruneTree`

```ts
interface PruneInput {
  tree: TreeNode[]                    // 根节点为 tree[0]
  clusters: Cluster[]
  dishes: Dish[]
  dietTags: DietTag[]
}

interface PrunedTree {
  empty: boolean
  rootId: string | null
  nodes: Map<string, PrunedNode>       // 已被折叠的节点不在其中
  clusterDishes: Map<string, string[]> // clusterId → 可用的 dishId[]
}

interface PrunedNode {
  id: string
  question: string
  options: PrunedOption[]              // 1 或 2 个
  any?: { label: string; target: Target }
}

interface PrunedOption {
  id: string
  label: string
  caption: string
  image: string
  target: Target
}

function pruneTree(input: PruneInput): PrunedTree
```

**算法**（必须按此顺序）：

```
1. 按 `isDishAllowed` 过滤每个簇的菜品
   clusterDishes[cid] = dishes.filter(d => d.clusterId === cid && allowed(d))
2. 标记空的簇
3. 后序遍历树（自底向上）：
   a. option.target.kind === 'leaf' → 存活的条件是 clusterDishes[target.id] 非空
   b. option.target.kind === 'node' → 存活的条件是子节点存活
   c. node.any 同理
   d. node 的所有 option 与 any 全死 → node 死
   e. 恰好 1 个 option 存活 → node 折叠：父节点直接用这个 option 作为目标
4. 根节点死 → 返回 { empty: true }
```

**折叠的语义**：折叠不是"删掉这一层"，是"父节点不再展示这个子节点页面，直接把它的唯一选项当成父节点的选项之一"。实现上，父节点的 `options` 里出现这个被折叠节点的 `question` 与唯一 option 的内容。

| 场景 | 期望 |
|---|---|
| 用户 `['素食']` | L4「肉多」侧全空 → L4 折叠为单选题，实际只走 3 层 |
| 用户 `['素食','辣']` | 剩 4 簇 → 2 层 |
| 用户 `[]` | 4 层完整，16 簇 |

**必须测的不变量**：`pruneTree` 输出的任何节点，`options.length ∈ {1, 2}`，**永不为 0**。为 0 说明折叠逻辑漏了。

### 4.3 `resolveStep`

```ts
function resolveStep(
  pruned: PrunedTree,
  path: string[],           // 已选 option id
): { kind: 'question'; node: PrunedNode }
 | { kind: 'leaf'; clusterId: string }
 | { kind: 'done'; reason: string }
```

```
node = pruned.nodes.get(pruned.rootId)
for id of path:
  opt = node.options.find(o => o.id === id) ?? node.any_if_matched
  if (!opt) return { kind: 'done', reason: 'INVALID_PATH' }
  if (opt.target.kind === 'leaf') return { kind:'leaf', clusterId: opt.target.id }
  node = pruned.nodes.get(opt.target.id)
return { kind: 'question', node }
```

`any` 的匹配：`any` 没有 id，用哨兵 `'__any__'` 表示。调用方传入 `'__any__'` 时走 `node.any.target`。

### 4.4 `rankCandidates`

```ts
interface RankCtx {
  dietTags: DietTag[]
  history: Array<{ id: string; date: string }>   // 最近 14 天
  now: number
  intent?: DishIntent
  seed: string
}

function rankCandidates(clusterDishIds: string[], allDishes: Dish[], ctx: RankCtx): Dish[]
```

**返回全部可用菜品，已排序，升序（分数低的在前）。** 调用方取前 2 作为第 5 组的两个选项。

**打分（越低越优先）**：

```
s = 0
if 该菜在 history 中且日期距今 ≤ 3 天    → s += 1000
if 该菜在 history 中且距今 4–14 天        → s += 100
s -= 10 × pathMatch(dish, ctx.intent)
s += 0.5 × hashUnit(ctx.seed + dish.id)
```

```
pathMatch(d, intent) =
  (intent.heat   && d.heat === intent.heat ? 1 : 0) +
  (intent.maxMinutes && d.minutes <= intent.maxMinutes ? 1 : 0) +
  (intent.acquire && d.acquire ∩ intent.acquire ≠ ∅ ? 1 : 0)
```

| 规则 | 说明 |
|---|---|
| 历史分只分两档（1000 / 100），不连续 | 避免"最近三天"和"三天前"因时间差产生抖动 |
| `seed` 必须含日期 | 同一天同一用户结果稳定；换天自然变化 |
| 平手时靠 hash 打散 | 保证"同一簇每次给的两道菜不会永远一样" |

**不变量**：`rankCandidates` 的输出长度 = `clusterDishIds.length`，排序不丢元素。**不得**在排序阶段再过滤（忌口已在 `pruneTree` 完成）。

---

## 5. `outfit/`

### 5.1 上下文

```ts
interface OutfitCtx {
  mode: SeasonMode
  band: Band
  tOutRow: number          // 未修正的原始体感温度
  tOutEff: number          // adjustOutdoorTemp 之后
  tIn: number
  cold: ColdTolerance
  commute: Commute
  scene: Scene
  formalityBump: number    // -1 | 0 | 1
  weather: WeatherSnapshot | null
  items: ReadonlyMap<string, Item>
  historyIds: string[]     // 最近 14 天穿过的模板 id
  now: number
  seed: string
}
```

### 5.2 规则表（实现必须逐条对应 PRD §6.6）

#### 冬季模式

| Rule | 判据 | 失败条件 |
|---|---|---|
| H1 | 结构 | `outer === null` 且 `Δ ≥ 3`（必须有外套却无） |
| H2 | 内搭 | `inner ∉ indoorRange(tIn, cold, commute)` |
| H3 | 总分 | `total < outdoorRange(band, cold)[0]` |
| H4 | 外套 | `\|outer − outerTargetDelta(band, tIn)\| > tol`（默认 tol=2） |
| H5 | 可脱 | `tOutEff − tIn > 8` 且 `outer` 的 `removal ∉ {必脱,通常脱}` |
| H6 | 暖气 | `tIn ≥ 26` 且 内搭上装 `warmth > 3` |

#### 夏季模式

| Rule | 判据 | 失败条件 |
|---|---|---|
| H7 | 内搭 | `inner > outdoorRange(band, cold)[1]` |
| H8 | 室内不冷 | `inner + outer < indoorRange(tIn, cold, commute)[0]` |
| H9 | 可收纳 | `outer !== null` 且 `items[outer].packable !== true` |
| H10 | 必须有外搭 | `indoorMid(tIn,cold) − outMid > 6` 且 `outer === null` |
| H11 | 高温 | `weather.tempMax ≥ 35` 且 outer 的 `pattern` 属于绒/针织类（由 `Item.material` 判定，见下） |

> H11 依赖一个 `Item.material` 字段。当前 `items.json` 没有。**这是本文对 data-model 的一处补充请求**：`Item` 增加 `material: '棉'|'针织'|'绒'|'化纤'|'皮革'|'牛仔'|null`。

#### 单层模式

| Rule | 判据 | 失败条件 |
|---|---|---|
| H12 | 单层 | `outer !== null` 或 `total ∉ outdoorRange(band, cold)` |

#### 公共

| Rule | 判据 | 失败条件 |
|---|---|---|
| H13 | 正式度 | 三件内搭 + 外套的 `formality` 极差 > 1 |
| H14 | 极端天气 | 由 `composeOutfits` 在**模式判定之前**处理，见 §5.4 |
| H15 | 重复单品 | `tpl.inner` 有重复 id，或 `outer` 与 inner 重复 |

### 5.3 `checkTemplate`

```ts
function checkTemplate(
  tpl: OutfitTemplate,
  ctx: OutfitCtx,
  tol?: { outer: number; indoorDelta: number },
): RuleResult
```

按 `ctx.mode` 选对应规则组，全部跑完后返回 `{ ok, failures, warmth }`。

`tol` 是降级用的容差，默认 `{ outer: 2, indoorDelta: 0 }`。

`indoorDelta` 的语义按模式不同：

| 模式 | 作用 |
|---|---|
| 冬季 | `indoorRange` 的**上界** + `indoorDelta` |
| 夏季 | `indoorRange` 的**下界** − `indoorDelta` |

> 方向相反是刻意的：冬天宁可内搭热一点（外套已脱），夏天宁可内搭凉一点（外搭能加）。见 PRD §6.6.5。

### 5.4 H14 的位置很重要

**极端天气在模式判定之前处理**，不是之后。

```
if (hasSevereAlert(weather)):
    mode = 预警对应模式          // 寒潮 → 冬季；高温 → 夏季
    tol.outer = 999              // 放松外观类约束
    强制 H3 下界 +2              // 宁可多穿
```

理由：预警状态下"该穿多少"由预警决定，不由温差决定。北京 −15°C 寒潮、室内 26°C，正常判定会得到"冬季"，但温差 41°C 会让 `Δ` 大得离谱，需要 `tol.outer` 放松；而高温预警时即使室内 20°C，也不能推荐内搭。

### 5.5 `scoreTemplate`

```ts
function scoreTemplate(tpl: OutfitTemplate, ctx: OutfitCtx): number
```

**越低越优先。**

```
s = 0
if (tpl.id ∈ ctx.historyIds)                              s += 30
if (tpl.scene !== ctx.scene)                              s += 20
s += |formalityOf(tpl) − (2 + ctx.formalityBump)| × 3      // formalityOf 取内搭三件的中位数
if (colorConflict(tpl, palette))                           s += 10
if (ctx.commute === '骑行' && outer && !outer.windproof)    s += 8
if (ctx.commute === '骑行' && 内搭上装 不 breathable)         s += 4
if (hasPrecip(ctx.weather) && outer && !outer.waterproof)   s += 6
s += 0.5 × hashUnit(ctx.seed + tpl.id)
```

`colorConflict`：按 PRD S1，除中性色外有彩色 > 2 种即冲突；或主辅色色相差 < 30° 且明度差 < 15（撞色）。

### 5.6 `expandSubstitutions`

```ts
function expandSubstitutions(
  tpl: OutfitTemplate,
  ctx: OutfitCtx,
): OutfitTemplate[]
```

按 D16 的 C1–C5 生成变体，返回 `[原模板, ...变体]`，最多 4 个。

| 条件 | 实现 |
|---|---|
| C1 同层同模式 | 只在该槽位的同 `role` 单品里换 |
| C2 同正式度 | `formality` 差 = 0 |
| C3 分值相近 | `\|warmth 差\| ≤ 1` |
| C4 色系相容 | 替换后 S1 仍成立 |
| C5 不撞色 | 替换后 `colorConflict` 仍为 false |

**变体必须重新跑 `checkTemplate`**，通过才返回。**这是"替换不破坏合法性"的保证**。

### 5.7 `composeOutfits`

```ts
interface ComposeResult {
  mode: SeasonMode
  outfits: OutfitTemplate[]     // 2–3 套
  degradations: DegradationId[]
}

type DegradationId =
  | 'OUTER_TOL_3' | 'INDOOR_RELAXED' | 'BAND_SHIFTED'
  | 'SCENE_EXPANDED' | 'NEAREST_ONLY'

function composeOutfits(
  templates: OutfitTemplate[],
  items: ReadonlyMap<string, Item>,
  ctx: OutfitCtx,
): ComposeResult
```

**算法**（顺序不可变）：

```
1. mode = decideMode(ctx.tOutEff, ctx.tIn)（H14 已在调用方处理）
2. pool = templates.filter(t => t.mode === mode && t.scene === ctx.scene)
3. attempts = [
     { outerTol: 2,   indoorDelta: 0, bandShift: 0, tag: null },
     { outerTol: 3,   indoorDelta: 0, bandShift: 0, tag: 'OUTER_TOL_3' },
     { outerTol: 3,   indoorDelta: 2, bandShift: 0, tag: 'INDOOR_RELAXED' },
     { outerTol: 3,   indoorDelta: 2, bandShift: 1, tag: 'BAND_SHIFTED' },
   ]
4. for attempt of attempts:
     cands = pool.filter(t => checkTemplate(t, bandShifting(ctx, attempt), attempt.tol).ok)
     if (cands.length >= 2) break
5. if (cands.length < 2):
     pool = templates.filter(t => t.mode === mode)        // 放开场景
     重跑第 4 步最后一次 attempt
     degradations.push('SCENE_EXPANDED')
6. if (cands.length < 2):
     cands = [argmin over ALL templates of |totalWarmth − 目标中值|]
     degradations.push('NEAREST_ONLY')
     只返回 1 套
7. 对 cands 跑 expandSubstitutions，展开成候选池
8. 按 scoreTemplate 升序排序
9. 取前 3，跳过与已选套"内搭上装 id 相同"的（多样性）
10. 返回 { mode, outfits, degradations }
```

**必须遵守的三条**：

| 约束 | 理由 |
|---|---|
| 每次降级都记 `degradations` | 结果页要留痕（PRD §6.6.5） |
| 永不返回空数组 | 第 6 步保证兜底；空数组会让前端崩 |
| 返回前不再做任何过滤 | 排序即终态 |

**边界用例**：

| 输入 | 期望 |
|---|---|
| 某场景某模式池为 0（如 T8 + 运动户外） | 退到 `SCENE_EXPANDED`，返回 2 套 |
| 所有模板都不通过 | 退到 `NEAREST_ONLY`，返回 1 套并带标记 |
| 只有 1 套通过 | 第 5 步不触发（cands.length < 2 但 pool 非空）→ 应正常返回 1 套 + 不标 NEAREST |

> 最后一条要特别注意实现：`cands.length === 1` 时不该立刻跳到 `NEAREST_ONLY`。只有 **pool 为空** 才跳。

---

## 6. 测试矩阵

### 6.1 P0-A 七场景（必须全绿）

测试用固定 fixture：18 件单品 + 6 套合成模板。目的是验证**判定逻辑**，不是验证真实模板质量。

| # | 输入 | 期望 mode | 期望判定 |
|---|---|---|---|
| S1 | tOut −5, tIn 21, 公交, 正常 | 冬季 | 内搭 7（长袖T2+牛仔裤3+运动鞋2）+ 厚羽绒 11 → H2 ✅ H3 ✅ |
| S2 | tOut 0, tIn 25, 公交, 正常 | 冬季 | 内搭 5（衬衫1+薄裤2+运动鞋2）+ 羽绒 9 → 全过 |
| S3 | tOut 5, tIn 21, **骑行**, 正常 | 冬季 | `tOutEff = 2`；内搭上界因骑行 −1；内搭 7 通过 |
| S4 | tOut 15, tIn 21, 步行, 正常 | 冬季 | 内搭 7 + 薄外套 3 → 总分 10 ≥ 下界 6 |
| S5 | tOut 25, tIn 21, 公交, 正常 | **夏季** | 内搭 4（短袖0+薄裤2+运动鞋2）≤ 上界 7；+薄开衫 2 ≥ 下界 5 |
| S6 | tOut 33, tIn 22, 公交, 正常 | **夏季** | 内搭 4 ≤ 上界 5；+防晒衣 1 = 5 ≥ 下界 4.5 |
| S7 | tOut −5, tIn 25, **开车**, 正常 | 冬季 | `tOutEff = −3`；内搭 6 + 羽绒 9 |

### 6.2 规则单测覆盖要求

| 规则 | 必须有的用例 |
|---|---|
| H2 | 边界：正好等于 lo、正好等于 hi、lo−0.1、hi+0.1 |
| H3 | 下界等号通过，下界−0.1 失败 |
| H4 | `\|diff\| = 2` 通过，`2.1` 失败 |
| H5 | 温差 8.0 不触发，8.1 触发 |
| H8 | 夏季内搭+外搭正好等于下界 |
| H12 | 单层模式外套非空必失败 |
| H13 | 正式度极差 1 通过、2 失败 |
| H15 | 内搭三件有重复 id |

### 6.3 不变量测试

| 编号 | 不变量 |
|---|---|
| I1 | `pruneTree` 输出的任何节点 `options.length ∈ {1,2}` |
| I2 | `rankCandidates` 输出长度 == 输入长度 |
| I3 | `composeOutfits` 永不返回空数组 |
| I4 | 所有返回的 outfit 都通过了 `checkTemplate`（用同一 ctx 复跑一遍断言 `ok === true`） |
| I5 | `bandOf` 对 14 个边界值结果符合 §3.1 |
| I6 | 同 seed 同输入，两次调用结果完全相同 |

**I4 是最有价值的一条**：它在"组合"和"校验"之间建立了闭合，替换规则出错会立刻暴露。

---

## 7. 对上游文档的两处补充请求

实现时发现两处缺口，需回 data-model 补：

| 编号 | 缺口 | 建议 |
|---|---|---|
| DR-1 | `Item` 缺 `material` 字段，无法实现 H11（高温禁用绒/针织） | 加 `material: '棉'\|'针织'\|'绒'\|'化纤'\|'皮革'\|'牛仔'\|null` |
| DR-2 | `Item` 缺 `waterproof`，但雨天替换规则需要 | 加 `waterproof?: boolean` |

这两条不阻塞域函数开发（可以用 `?.` 兜底），但**必须在 P2 数据建设前补**，否则 72 套模板的材质信息无处可放。

---

## 8. 实现期发现（2026-11-29）

编码时对照 PRD 原文发现一处**符号写反**，已按正确语义实现，此处留痕。

### F8：H5 的方向反了

| 项 | 内容 |
|---|---|
| PRD 原文 | `T_out − T_in > 8°C` 时，外套必须可脱（§6.6.1 H5） |
| 问题 | 该条件成立时 `d > 8 > 2`，模式判定必然给出**夏季**。也就是这条规则写在冬季分支里，**永远不会触发**，是死代码 |
| 正确语义 | 「室内明显比室外热」→ `T_in − T_out > 8`。这才是"进门要脱外套"的场景（冬天 −5°C 室外 / 21°C 办公室，差 26） |
| 实现 | `check.ts` 用 `ctx.tIn - ctx.tOutEff > 8` |
| 验证 | S1（21 − (−4) = 25）触发；S4（21 − 14 = 7）不触发 |
| 影响 | 若照原文实现，冬天所有"该提醒脱外套"的场景都不会被约束到 |

> 这类错误只有落到代码里才会暴露——PRD 阶段读起来是通顺的。

### F9：`Dish` 没有 `heat` 字段

| 项 | 内容 |
|---|---|
| 本文 §4.4 原文 | `pathMatch = (intent.heat && d.heat === intent.heat ? 1 : 0) + …` |
| 问题 | `Dish` 类型里没有 `heat`，只有 `spicyLevel: 0..3`；`heat` 在 `Cluster` 上 |
| 为什么不能直接用 cluster | 第 5 组的候选排序是在**簇内**做的，簇的 heat 对所有菜相同，等于没有区分度 |
| 实现 | 新增 `heatOf(dish): Heat`，按 `spicyLevel ≥ 2 → 辣` 派生（`candidates.ts`） |
| 影响 | 无结构改动，但 `intent.heat` 的排序能力依赖 `spicyLevel` 标注质量；建数据时要保证辣度分级与 `cluster.heat` 一致 |

---

## 9. 实现进度（截至 2026-11-29）

| 模块 | 状态 | 测试 |
|---|---|---|
| `warmth/` 9 个函数 | ✅ 完成 | 42 例 |
| P0-A 七场景 | ✅ 全绿 | 8 例 |
| `outfit/check.ts`（H1–H16） | ✅ 完成 | 含负例 |
| `outfit/score.ts` | ✅ 完成 | 间接覆盖 |
| `outfit/substitute.ts` | ✅ 完成 | 由 I4 覆盖 |
| `outfit/compose.ts` | ✅ 完成 | 含降级链 |
| `dish/eligible.ts` | ✅ 完成 | 5 例（含要求型/排除型） |
| `dish/prune.ts` + `resolve.ts` | ✅ 完成 | 含层数自适应断言 |
| `dish/candidates.ts` | ✅ 完成 | 含 I2 / 确定性 |
| `packages/data` 数据 + V1–V13 | ✅ 完成 | 14 例 |

运行方式：`pnpm test`（或 `node node_modules/vitest/vitest.mjs run`）。当前共 **113 个测试**，`tsc --noEmit` 无错误。

### F10：`Δ` 可以超过现有最厚的外套

| 项 | 内容 |
|---|---|
| 现象 | T8（代表温度 −12°C）+ 室内 21°C 时，`Δ = outdoorMid − indoorMidNoSit = 21.5 − 5.5 = 16`，但池里最厚的厚羽绒只有 11 分。H4 要求 `\|outer − 16\| ≤ 2`，**无解** |
| 为什么之前没发现 | P0-A 只跑到 −5°C（T7，`Δ = 11`），恰好落在上限 |
| 修正 | H4 的下界被「现有最厚外层」封顶：`lo = min(Δ − tol, maxOuterWarmth)`，上界仍是 `Δ + tol` |
| 语义 | 「至少要够厚，厚到我们有为止；但别过头」。要求一件不存在的衣服没有意义 |
| 验证 | T8 用厚羽绒 11 通过；T4（`Δ = 2.5`）行为不变 |

> 这条是 V9 构建校验第一次跑起来时暴露的。**手工算 7 个场景不会碰到，跑满 8 个温度带才会。**



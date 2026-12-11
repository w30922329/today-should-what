# 数据模型

| 项 | 值 |
|---|---|
| 版本 | v0.1-draft |
| 状态 | 待逐行审查 |
| 上游 | `02-architecture.md` v0.1、`01-prd.md` v0.6 |
| 硬约束 | **本文冻结后，前后端字段名逐字一致，不允许各自"顺手改一下"** |

> 字段一经确定，任何一方要改都得回到本文改，再同步到另一端。
> 所有枚举只在 §2 定义一次，别处只引用。

---

## 1. 范围

| 存储位置 | 内容 | 本文小节 |
|---|---|---|
| SQLite | `user`、`profile`、`weather_cache` 三张表 | §3 |
| localStorage | `uid`、画像缓存、推荐历史、流程进度 | §4 |
| 前端 bundle | `dishes.json`、`items.json`、`outfits.json`、`palette.json` | §5 |
| API 传输 | `WeatherSnapshot`、`OutfitDetection`、`UserProfile` 等 | §6 |

**照片不属于任何数据对象。** 它只存在于请求内存中（架构 ADR-4），本文不为其定义模型。

---

## 2. 枚举（唯一定义处）

全部定义在 `packages/shared/src/enums.ts`，以中文常量字符串作为字面量类型。

> **为什么用中文枚举值**：`dishes.json` 和 `outfits.json` 要由人手工编写与校对（90–120 道菜、72 套模板）。`"夏季"` 比 `"summer"` 对写数据的人更直接，也省一层映射。代价是拼写必须严格，靠 §7 的构建期校验兜住。

### 2.1 穿搭相关

```ts
export type SeasonMode    = '冬季' | '单层' | '夏季'
export type Scene         = '通勤' | '休闲' | '运动户外'
export type LayerRole     = '内搭上装' | '内搭下装' | '内搭鞋' | '冬季外套' | '夏季外搭'
export type Removal       = '必脱' | '通常脱' | '通常不脱' | '无'
export type Pattern       = '纯色' | '条纹' | '格纹' | '印花' | 'LOGO'
export type Commute       = '步行' | '骑行' | '公交地铁' | '开车'
export type ColdTolerance = '怕冷' | '正常' | '怕热'
export type OfficeTemp    = '偏冷' | '正常' | '偏热'
export type ScenePref     = '通勤为主' | '休闲为主' | '都要'
export type Thickness     = '薄' | '中' | '厚'
```

| 枚举 | 取值个数 | 备注 |
|---|---|---|
| `SeasonMode` | 3 | 判定逻辑见 PRD §6.5.3 |
| `LayerRole` | 5 | **决定分数怎么加**：前三个进 `innerWarmth`，后两个进 `outerWarmth` |
| `Removal` | 4 | 只有冬季外套用；夏季外搭恒为"随身"，不设值 |
| `Scene` | 3 | 对应 72 套 = 8 带 × 3 场景 × 3 套 |
| `OfficeTemp` | 3 | 映射 18 / 21 / 25°C |

### 2.2 菜品相关

```ts
export type DietTag  = '辣' | '牛羊肉' | '海鲜' | '内脏' | '香菜' | '素食' | '清真'
export type Acquire  = '自己做' | '外卖' | '堂食'
export type DishForm = '汤水' | '干爽'
export type Staple   = '米饭' | '面食'
export type Heat     = '辣' | '不辣'
export type MeatRatio = '肉多' | '菜多' | '均衡'
```

### 2.3 温度带

```ts
export type Band =
  | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7' | 'T8'
```

| 带 | 温度 | 区间（PRD §6.5.6） |
|---|---|---|
| T1 | ≥30°C | 0 – 5 |
| T2 | 24–29°C | 2 – 7 |
| T3 | 18–23°C | 4 – 8 |
| T4 | 12–17°C | 6 – 10 |
| T5 | 6–11°C | 8 – 13 |
| T6 | 0–5°C | 10 – 16 |
| T7 | −8–0°C | 13 – 20 |
| T8 | <−8°C | 17 – 26 |

### 2.4 错误码

```ts
export type ErrorCode =
  | 'BAD_REQUEST'      // 参数不合法
  | 'UNKNOWN_USER'     // X-User-Id 不存在
  | 'UPSTREAM_TIMEOUT' // 天气或视觉模型超时
  | 'UPSTREAM_FAILED'  // 上游返回错误
  | 'IMAGE_INVALID'    // 图片无法解码 / 非图片
  | 'IMAGE_TOO_LARGE'  // 超过 6MB
  | 'RATE_LIMITED'     // 超过 60 次/分钟
  | 'INTERNAL'         // 兜底
```

---

## 3. 服务端（SQLite）

数据库文件：`data/app.db`。单文件，备份即复制（架构 A5）。
时间字段统一 **ISO 8601 带时区字符串**（`2026-11-28T16:18:08+08:00`），SQLite 无原生时间类型，存 TEXT。

### 3.1 `user`

| 列 | 类型 | 可空 | 默认 | 说明 |
|---|---|---|---|---|
| `id` | TEXT | 否 | — | PK，前端生成的 UUID v4 |
| `invite_code` | TEXT | 是 | NULL | 邀请码，用于统计来源，不做校验 |
| `created_at` | TEXT | 否 | — | 首次建用户时间 |
| `last_seen_at` | TEXT | 是 | NULL | 最近一次请求时间 |

```sql
CREATE TABLE user (
  id           TEXT PRIMARY KEY,
  invite_code  TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX idx_user_invite ON user(invite_code);
```

| 约束 | 说明 |
|---|---|
| `id` 由前端生成，服务端不校验格式（只校验非空、长度 ≤ 64） | 20 人自用，不值得做 ID 体系 |
| 不存密码、不存手机号、不存设备指纹 | 无鉴权设计（架构 §10 已知限制） |

### 3.2 `profile`

与 `user` **一对一**，用 `user_id` 作主键（不是另开自增 id）。

| 列 | 类型 | 可空 | 默认 | 说明 |
|---|---|---|---|---|
| `user_id` | TEXT | 否 | — | PK，FK → `user.id` |
| `city` | TEXT | 是 | NULL | 用户选的城市名。空表示"未设置，需用定位或手选" |
| `commute` | `Commute` | 否 | `'步行'` | 通勤方式 |
| `cold_tolerance` | `ColdTolerance` | 否 | `'正常'` | 怕冷怕热 |
| `scene_pref` | `ScenePref` | 否 | `'都要'` | 常穿场合 |
| `office_temp` | `OfficeTemp` | 否 | `'正常'` | 用户三选一的原始答案 |
| `indoor_temp` | REAL | 否 | `21` | 实际生效的 `T_in`，由 `office_temp` 映射，可在设置页精调 |
| `diet_tags` | TEXT | 否 | `'[]'` | JSON 数组，元素为 `DietTag` |
| `updated_at` | TEXT | 否 | — | 任何字段变更时更新 |

```sql
CREATE TABLE profile (
  user_id        TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  city           TEXT,
  commute        TEXT NOT NULL DEFAULT '步行',
  cold_tolerance TEXT NOT NULL DEFAULT '正常',
  scene_pref     TEXT NOT NULL DEFAULT '都要',
  office_temp    TEXT NOT NULL DEFAULT '正常',
  indoor_temp    REAL NOT NULL DEFAULT 21,
  diet_tags      TEXT NOT NULL DEFAULT '[]',
  updated_at     TEXT NOT NULL
);
```

**两个字段为什么同时存在**：

| 字段 | 角色 |
|---|---|
| `office_temp` | 用户回答的**原始三档**，用于统计与回显 |
| `indoor_temp` | **实际参与计算**的数值 |

映射：`偏冷 → 18`、`正常 → 21`、`偏热 → 25`。
用户若在设置页精调，只改 `indoor_temp`，`office_temp` 保持不变（回显仍显示"正常（已精调 23°C）"）。

> 冗余是刻意的。**计算只读 `indoor_temp`**，禁止在别处再写一次三档映射。

### 3.3 `weather_cache`

| 列 | 类型 | 可空 | 默认 | 说明 |
|---|---|---|---|---|
| `city` | TEXT | 否 | — | 城市名，归一化后的键 |
| `date` | TEXT | 否 | — | `YYYY-MM-DD`，按用户本地日期 |
| `payload` | TEXT | 否 | — | `WeatherSnapshot` 的 JSON |
| `fetched_at` | TEXT | 否 | — | 抓取时间，用于判断 30 分钟过期 |

```sql
CREATE TABLE weather_cache (
  city       TEXT NOT NULL,
  date       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (city, date)
);
CREATE INDEX idx_weather_fetched ON weather_cache(fetched_at);
```

| 规则 | 说明 |
|---|---|
| 主键 | `(city, date)` 联合主键，天然去重 |
| 过期 | `now − fetched_at > 30 分钟` 视为过期，重新抓；过期不等于删除 |
| 清理 | 每日定时删除 `date < 今天 − 2 天` 的行 |
| 城市归一 | `上海` / `上海市` 视为同一键，归一化函数在 `apps/api/src/providers/weather/normalize.ts` |

---

## 4. 客户端本地存储（localStorage）

全部加前缀 `tsw:`（today-should-what），避免与其他页面冲突。

| 键 | 类型 | 说明 | 丢失影响 |
|---|---|---|---|
| `tsw:uid` | string | userId | **严重**：变成新用户，画像重填 |
| `tsw:schema` | number | 本地数据结构版本，与 §8 对应 | 中：版本不符时清空重建 |
| `tsw:profile` | `UserProfile` JSON | 画像副本，用于首屏免请求 | 低：下次读接口 |
| `tsw:log` | `RecommendLog` JSON | 最近 14 天推荐记录 | 低：轮换降权失效 |
| `tsw:dish-progress` | `DishProgress` JSON | 菜品流程当前进度 | 低：从头再来 |
| `tsw:settings` | `Settings` JSON | 界面偏好（如是否已看过头像引导） | 无 |
| `tsw:memory` | `MemoryEntry[]` | 最近 5 条偏好摘要（§6.5） | 低：agent 少一点上下文 |
| `tsw:trace` | `AgentTrace[]` | 最近 20 条会话 trace，可导出 | 无 |

### 4.1 `RecommendLog`

```ts
interface RecommendLog {
  version: 1
  dishes: Array<{ id: string; date: string }>   // 最多保留 14 天
  outfits: Array<{ id: string; date: string }>  // 模板 id，最多 14 天
}
```

| 规则 | 说明 |
|---|---|
| 保留窗口 | 14 天，超出的在读入时丢弃 |
| 容量上限 | 各 200 条，超出按时间截断（防 localStorage 撑爆） |
| 用途 | 只给 S3「近期展示过的降权」和 §5.3.4「最近推过的排后」用 |

### 4.2 `DishProgress`

```ts
interface DishProgress {
  version: 1
  treeVersion: number      // 与 dishes.json 的 version 对齐
  path: string[]           // 已选的 option id 序列，如 ['soup','rice']
  startedAt: string        // ISO 时间
}
```

| 规则 | 说明 |
|---|---|
| 失效条件 | `treeVersion` 与当前数据不符 → 丢弃 |
| 超时 | `startedAt` 超过 2 小时 → 丢弃（半天的饭不该接着上次的选） |

### 4.3 写入策略

| 场景 | 策略 |
|---|---|
| 画像变更 | 先写 localStorage，再 `PUT /api/profile`；失败不回滚本地（下次再同步） |
| 推荐产生 | 同步写 `tsw:log` |
| 每步选择 | 写 `tsw:dish-progress` |

---

## 5. 静态数据（打包进前端）

位置：`packages/data/src/*.json`。全部带 `version` 字段，构建期由 zod 校验（§7）。

### 5.1 `dishes.json`

```ts
interface DishesFile {
  version: number
  tree: TreeNode[]
  clusters: Cluster[]
  dishes: Dish[]
}

interface TreeNode {
  id: string                    // 'L1' ~ 'L4'
  question: string              // 页面问题文案
  options: TreeNodeOption[]     // 恰好 2 个（PRD D10）
  any?: AnyOption               // 可选，"都行"
}

interface TreeNodeOption {
  id: string                    // 'soup' | 'dry' | ...
  label: string                 // '带汤水'
  caption: string               // 图注，一句话，防用户猜分类
  image: string                 // 相对路径，如 'dish/l1-soup.webp'
  target: Target
}

interface AnyOption {
  label: string                 // '都行'
  target: Target
}

type Target =
  | { kind: 'node'; id: string }
  | { kind: 'leaf'; id: string }  // 指向 cluster.id
```

| 约束 | 检查 |
|---|---|
| `tree` 中每个 `options` 长度 = 2 | 构建期断言 |
| 所有 `target.id` 可解析（node 存在或 cluster 存在） | 构建期断言 |
| 从根节点出发无环、无孤儿节点 | 构建期断言 |
| 任意路径深度 ≤ 4 | 构建期断言 |
| `any` 只允许出现在 L4（PRD §5.3.2） | 构建期断言 |

```ts
interface Cluster {
  id: string        // 'soup-rice-spicy-meat'
  path: string[]    // ['soup','rice','spicy','meat']，与选项 id 对齐
  form: DishForm
  staple: Staple
  heat: Heat
  meatRatio: MeatRatio
}

interface Dish {
  id: string                    // 'd001'
  name: string                  // '酸菜鱼配饭'
  clusterId: string             // FK → Cluster.id
  image: string                 // 'dish/d001.webp'
  dietTags: DietTag[]           // 可能为空数组
  acquire: Acquire[]            // 至少 1 个
  minutes: number               // 预估耗时（分钟）
  spicyLevel: 0 | 1 | 2 | 3     // 0 不辣，3 很辣；用于候选排序
  keywords: string[]            // 路径匹配用，如 ['酸','鱼','汤']
}
```

| 约束 | 检查 |
|---|---|
| 每簇菜品数 ≥ 4（PRD §5.3 下限） | 构建期断言 |
| 汤+米两簇允许 4–5（PRD R14） | 允许，不额外惩罚 |
| `clusterId` 必须存在 | 外键断言 |
| `acquire` 非空 | 断言 |
| `minutes` ∈ [1, 180] | 断言 |

**菜品数核算**：16 簇 × 4–8 = 90–120 道。

### 5.2 `items.json`

抽象单品池（15–20 件），是 72 套模板的组成部分，也是替换规则的候选来源。

```ts
interface ItemsFile {
  version: number
  items: Item[]
}

interface Item {
  id: string
  name: string                // '毛衣'
  role: LayerRole             // 决定进 inner 还是 outer
  warmth: number              // 0–12
  formality: 1 | 2 | 3 | 4    // 运动/休闲/通勤/正式
  colors: ColorName[]         // 可用的配色，引用 palette
  pattern: Pattern
  material: ItemMaterial | null   // 棉/针织/绒/化纤/皮革/牛仔；H11 依赖
  removal?: Removal           // 仅 role 为外套/外搭时有意义
  breathable?: boolean        // 骑行场景用
  windproof?: boolean         // 骑行/大风场景用
  waterproof?: boolean        // 雨天替换规则用
  packable?: boolean          // 夏季外搭必须为 true
}

type ItemMaterial = '棉' | '针织' | '绒' | '化纤' | '皮革' | '牛仔'
```

| 约束 | 检查 |
|---|---|
| `role` 为 `内搭*` 时 `warmth` ≤ 6 | 上装/下装/鞋各自上限 |
| `role` 为 `冬季外套` 或 `夏季外搭` 时必须有 `removal` | 断言 |
| `role` 为 `夏季外搭` 时 `packable` 必须为 true | 断言（PRD H9） |
| 每个 `role` 至少 2 个单品 | 否则无法替换 |
| `role` 为外层时必须填 `material` | H11 高温禁用绒/针织依赖它 |

### 5.3 `outfits.json`

72 套 = 8 带 × 3 场景 × 3 套。

```ts
interface OutfitsFile {
  version: number
  templates: OutfitTemplate[]
}

interface OutfitTemplate {
  id: string                  // 'T6-通勤-01'
  band: Band
  scene: Scene
  mode: SeasonMode
  inner: [string, string, string]   // [内搭上装 id, 内搭下装 id, 内搭鞋 id]
  outer: string | null              // 冬季外套 / 夏季外搭 的 item id；单层模式为 null
  colors: [ColorName, ColorName]    // [主色, 辅色]
}

interface ColorName { /* 见 palette */ }
```

**注意：模板里没有 `innerWarmth` / `outerWarmth` 字段。**

| 理由 | 说明 |
|---|---|
| 单一事实来源 | 分值只存在 `items.json`，模板引用 id，分数在加载时计算 |
| 防不一致 | 避免"改了单品分但忘了改模板分"这类静默错误 |
| 符合 D8 | 组合与得分都由规则算，数据只描述"穿了什么" |

计算函数在 `domain/warmth/score.ts`：

```ts
computeWarmth(template, itemMap) → { innerWarmth, outerWarmth, totalWarmth }
```

### 5.4 `palette.json`

颜色是 S1（≤2 有彩色）和替换规则 C4/C5 的基础。

```ts
interface PaletteFile {
  version: number
  colors: PaletteColor[]
}

interface PaletteColor {
  name: ColorName       // '藏青'
  hex: string           // '#1F2A44'
  neutral: boolean      // 白/黑/灰/藏青/米/卡其 为 true（PRD S1）
  hue: number           // 0–360
  lightness: number     // 0–100
}
```

| 约束 | 检查 |
|---|---|
| `neutral` 为 true 的必须与 PRD S1 的六个中性色一致 | 断言 |
| 至少 12 个颜色 | 保证组合空间 |

### 5.5 数据规模总表

| 文件 | 条目 | 预估大小（未压缩） |
|---|---|---|
| `dishes.json` | 4 节点 + 16 簇 + 90–120 道 | < 15KB |
| `items.json` | 15–20 件 | < 3KB |
| `outfits.json` | 72 套 | < 15KB |
| `palette.json` | 12–16 色 | < 2KB |
| **合计** | | **< 35KB，约 10KB gzip** |

---

## 6. 传输类型（API 契约）

定义在 `packages/shared/src/api.ts`，前后端共用。字段即 PRD 里的概念，不另起名。

### 6.1 `UserProfile`

```ts
interface UserProfile {
  city: string | null
  commute: Commute
  coldTolerance: ColdTolerance
  scenePref: ScenePref
  officeTemp: OfficeTemp
  indoorTemp: number
  dietTags: DietTag[]
  updatedAt: string
}
```

| 规则 | 说明 |
|---|---|
| `indoorTemp` 单位摄氏，范围 [16, 28] | 越界由 zod 拒绝，不做静默截断 |
| `dietTags` 允许空数组 | 表示无忌口 |
| 字段名用 camelCase，与 §3 的 snake_case 列名做一层映射 | 映射集中在 `apps/api/src/db/mappers.ts`，**只此一处** |

### 6.2 `WeatherSnapshot`

```ts
interface WeatherSnapshot {
  city: string
  date: string            // YYYY-MM-DD
  temp: number            // 当前气温
  feelsLike: number       // 体感，来自接口，不自算
  tempMax: number
  tempMin: number
  humidity: number | null
  windScale: string       // '3-4'
  precipProb: number      // 0–100
  text: string            // '多云'
  alerts: WeatherAlert[]
  fetchedAt: string       // ISO
}

interface WeatherAlert {
  type: string            // 上游原文，如 '寒潮'
  level: string           // '蓝色' | '黄色' | '橙色' | '红色'
  title: string
}
```

| 规则 | 说明 |
|---|---|
| `feelsLike` **必须**来自接口 | 若上游不提供，服务端拒绝响应并触发降级（PRD §6.3） |
| `alerts` 允许空数组 | |
| 时区 | 不传；`date` 由前端按本地时间给出 |

### 6.3 `OutfitDetection`

```ts
interface OutfitDetection {
  items: DetectedItem[]
  confidence: number        // 整体置信度 0–1
}

interface DetectedItem {
  layer: '内搭' | '外层'
  category: '上装' | '下装' | '鞋' | '外套'
  subCategory: string | null   // '毛衣' | '羽绒服' | null 表示没认出来
  thickness: Thickness
  confidence: number           // 0–1
}
```

| 规则 | 说明 |
|---|---|
| 不包含任何人像信息 | 无脸、无身材、无肤色字段 |
| `subCategory` 为 null 时 | 用 `category + thickness` 的默认分（`apps/api/src/providers/vision/defaults.ts`） |
| 整体 `confidence < 0.4` | 直接走降级，不给结论 |

### 6.4 体检响应

```ts
interface CheckResponse {
  detection: OutfitDetection
  innerWarmth: number
  outerWarmth: number
  indoor: { target: [number, number]; verdict: '刚好' | '偏薄' | '偏厚'; delta: number }
  outdoor: { target: [number, number]; verdict: '刚好' | '偏薄' | '偏厚'; delta: number }
  mode: SeasonMode
}
```

`verdict` 与 `delta` 的关系：`delta` 为带符号的分差（正数=偏厚），`verdict` 是它的三档离散化，阈值 ±1 分以内算"刚好"。

### 6.5 Agent 相关类型

详见 `03-agent-design.md`。此处只锁字段。

```ts
interface AgentRequest {
  text: string                 // 用户输入，≤200 字
  context: {
    module: 'dish' | 'outfit'
    date: string               // YYYY-MM-DD
    city?: string
    dietTags: DietTag[]
    indoorTemp: number
  }
  history: MemoryEntry[]       // ≤5 条
}

interface AgentReply {
  kind: 'text' | 'degraded'
  text?: string
  intent?: DishIntent | OutfitIntent
  usedTools: Array<{ name: string; resultIds: string[] }>
  reason?: string              // degraded 时的原因
}

interface DishIntent {
  form?: DishForm
  staple?: Staple
  heat?: Heat
  meatRatio?: MeatRatio
  maxMinutes?: number          // 5–120
  acquire?: Acquire[]          // 至少 1 个
}

interface OutfitIntent {
  scene?: Scene
  formalityBump?: -1 | 0 | 1
  needCheck?: boolean
  city?: string
  date?: string                // YYYY-MM-DD
}

interface MemoryEntry {
  date: string                 // YYYY-MM-DD
  kind: 'dish' | 'outfit'
  summary: string              // ≤40 字
  facts: Record<string, string>
}

interface AgentTrace {
  sessionId: string
  startedAt: string
  turns: TraceTurn[]
  outcome: 'ok' | 'degraded' | 'fallback'
}

interface TraceTurn {
  kind: 'llm' | 'tool'
  name?: string
  args?: unknown
  tokens?: { in: number; out: number }
  latencyMs: number
  rejected?: string
  resultSummary?: string       // ≤200 字，不存全量结果
}
```

| 规则 | 说明 |
|---|---|
| `AgentReply.usedTools[].resultIds` | 记录每次工具返回的菜品/模板 id，供 O2 守卫比对 |
| `intent` 仅一个有效，按 `context.module` 决定 | 不允许同时返回两个 |
| `MemoryEntry.summary` ≤40 字 | 超出截断，防 prompt 膨胀 |
| `AgentTrace` 不落服务器 | 仅 localStorage，上限 20 条会话 |


---

## 7. 校验与构建期守卫

**这是防"数据错了静默上线"的唯一手段。**

### 7.1 分层校验

| 层 | 手段 | 失败后果 |
|---|---|---|
| 类型 | TypeScript | 编译失败 |
| 结构 | zod schema（`packages/shared/src/schemas.ts`） | 构建失败 |
| 语义 | `packages/data/scripts/validate.ts` | **构建失败** |
| 规则自洽 | 同上的规则模拟器 | **构建失败** |

### 7.2 语义校验清单

`validate.ts` 必须逐条实现并在 CI 里跑：

| 编号 | 检查 | 对应需求 |
|---|---|---|
| V1 | 树每个节点恰好 2 个选项 | D10 |
| V2 | 所有 `target` 可解析，无环无孤儿 | §5.1 |
| V3 | 任意路径深度 ≤ 4 | D11 |
| V4 | 16 个簇全覆盖，无空簇 | PRD §5.3 |
| V5 | 每簇菜品 ≥ 4 | PRD §5.3 |
| V6 | 每簇至少 1 道菜在三餐时段都可达 | 可用性 |
| V7 | 72 套 = 8 带 × 3 场景 × 3 套，无缺无重 | §5.3 |
| V8 | 每套引用的 item id 全部存在 | §5.3 |
| V9 | **每套按其 band + mode 计算出的保暖分必须满足 PRD §6.5.7 的校验条件** | **最关键** |
| V10 | 每套的 `colors` 满足 S1（有彩色 ≤2） | PRD S1 |
| V11 | 每套内单品正式度差 ≤1 | PRD H13 |
| V12 | 每个 `role` 至少 2 个单品（保证可替换） | §5.2 |
| V13 | 所有 `image` 路径对应的文件存在 | 图片资产 |

> **V9 是这套数据模型最有价值的一条。** 它把 P0-A 手算的那 7 个场景变成了对 72 套模板的自动检查——只要有一套在某温度带下算出的保暖分不合格，构建直接失败。数据错误进不了线上。

### 7.3 图片资产检查

`V13` 要求 `dishes.json` 里每个 `image` 都能在 `apps/web/public/img/` 找到对应文件。缺图直接构建失败，不允许"上线后 404"。

---

## 8. 版本与迁移

| 位置 | 版本字段 | 不符时 |
|---|---|---|
| `dishes.json` | `version` | 前端检测到与 `tsw:dish-progress` 的 `treeVersion` 不符 → 丢弃进度 |
| 其他 JSON | `version` | 构建期校验，运行时不做兼容 |
| `tsw:schema` | number | 本地 schema 版本变更 → 清空所有 `tsw:*` 键 |
| SQLite | `PRAGMA user_version` | 启动时比对，高于代码则拒绝启动；低于则跑迁移脚本 |

| 规则 | 说明 |
|---|---|
| **不做向后兼容** | 20 人自用，无历史包袱。宁可清数据也不要写兼容分支 |
| 迁移脚本 | `apps/api/src/db/migrations/NNN-name.sql`，按序号执行，只增不改 |
| 迁移前 | 自动 `cp data/app.db data/app.db.bak-<时间戳>` |

---

## 9. 一致性与命名规则

| 规则 | 说明 | 判定 |
|---|---|---|
| 服务端列名 `snake_case`，API/前端 `camelCase` | 映射只在 `mappers.ts` | code review |
| 枚举值只在 §2 定义 | 任何地方写死字符串都算错 | grep 检查 |
| 温度带上下界只在 `shared/src/bands.ts` 定义 | 别处只引用 | grep 检查 |
| 分值表只在 `items.json` | 代码里不许出现数字常量 | PRD V9 兜底 |
| 所有时间字段 ISO 8601 带时区 | 不用 Unix 时间戳 | zod 正则 |
| 所有 JSON 文件必须带 `version` | | zod 要求 |

### 9.1 三条禁止

| 编号 | 禁止 | 为什么 |
|---|---|---|
| D1 | 禁止在 `outfits.json` 里写保暖分 | 会与 `items.json` 不一致，且 V9 检查失去意义 |
| D2 | 禁止在代码里硬编码温度带边界或分值 | 改数值要改数据文件，不是改代码 |
| D3 | 禁止前端与后端各自定义一份 `UserProfile` | 必须从 `@app/shared` 引用 |

---

## 10. 待确认

| ID | 问题 | 影响 |
|---|---|---|
| DM-1 | `diet_tags` 存 JSON 字符串还是拆关联表 | 现在选 JSON（简单）；若将来要"按忌口统计"再拆 |
| DM-2 | `weather_cache` 是否要存"最近一次成功"以防上游挂掉 | 现在不存；挂掉就走手选温度降级 |
| DM-3 | 菜品 `spicyLevel` 与 `dietTags` 里的"辣"是否重复 | 现在都有：`dietTags` 用于**过滤**，`spicyLevel` 用于**排序**。语义不同，保留 |
| DM-4 | `minutes` 是否需要分"自己做/外卖"两套 | 现在只有一套，外卖时长与做菜时长差异大，可能需要拆 |
| DM-5 | 颜色 `hue` 的撞色判定阈值（多少度算撞色） | 现在未定，替换规则 C4/C5 依赖它 |

> DM-5 是唯一会卡住实现的：没有撞色阈值，替换规则写不出来。建议先给个保守值（色相差 > 60° 视为不冲突），在 `palette.ts` 里作为常量，之后可调。

---

## 11. 与上游文档的对应

| 本文章节 | 上游依据 |
|---|---|
| §2.1 穿搭枚举 | PRD §6.5.3、§6.5.5 |
| §2.3 温度带 | PRD §6.5.6 |
| §3.2 `indoor_temp` | PRD §6.5.4（三档映射 + 精调） |
| §5.1 菜品树约束 | PRD §5.3.2、§5.3.3 |
| §5.2 单品 role | PRD §6.5.5 归层表 |
| §5.3 模板无分值字段 | 架构 ADR-1、PRD D8 |
| §7.2 V9 | P0-A `01-warmth-calibration.md` 的 7 个场景 |
| §4.1 `RecommendLog` | 架构 ADR-7 |

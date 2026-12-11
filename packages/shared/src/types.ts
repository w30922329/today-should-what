import type {
  Acquire,
  Band,
  ColdTolerance,
  Commute,
  DietTag,
  DishForm,
  Heat,
  ItemMaterial,
  LayerRole,
  MeatRatio,
  OfficeTemp,
  Pattern,
  Removal,
  Scene,
  ScenePref,
  SeasonMode,
  Staple,
} from './enums.js'

// ---------- 穿搭 ----------

export interface Item {
  id: string
  name: string
  /** 决定进 inner 还是 outer */
  role: LayerRole
  /** 0–12 */
  warmth: number
  /** 1 运动 / 2 休闲 / 3 通勤 / 4 正式 */
  formality: 1 | 2 | 3 | 4
  colors: string[]
  pattern: Pattern
  /** H11（高温禁用绒/针织）依赖此字段 */
  material: ItemMaterial | null
  /** 仅 role 为外层时有意义 */
  removal?: Removal
  /** 骑行场景加分 */
  breathable?: boolean
  windproof?: boolean
  waterproof?: boolean
  /** 夏季外搭必须为 true（PRD H9） */
  packable?: boolean
}

export interface OutfitTemplate {
  id: string
  band: Band
  scene: Scene
  mode: SeasonMode
  /** [内搭上装 id, 内搭下装 id, 内搭鞋 id] */
  inner: [string, string, string]
  /** 冬季外套 / 夏季外搭 的 item id；单层模式为 null */
  outer: string | null
  /** [主色, 辅色] */
  colors: [string, string]
}

export interface Warmth {
  inner: number
  outer: number
  total: number
}

export type ItemMap = ReadonlyMap<string, Item>

// ---------- 菜品 ----------

export interface Cluster {
  id: string
  path: string[]
  form: DishForm
  staple: Staple
  heat: Heat
  meatRatio: MeatRatio
}

export interface Dish {
  id: string
  name: string
  clusterId: string
  /** 可选：图片就位后填。缺省时前端用色块 + 菜名占位（V13 只校验已填的） */
  image?: string
  dietTags: DietTag[]
  acquire: Acquire[]
  minutes: number
  /** 0 不辣 → 3 很辣；用于候选排序（cluster.heat 用于分类） */
  spicyLevel: 0 | 1 | 2 | 3
  keywords: string[]
}

export type Target =
  | { kind: 'node'; id: string }
  | { kind: 'leaf'; id: string }

export interface TreeNodeOption {
  id: string
  label: string
  caption: string
  /** 可选：组图就位后填 */
  image?: string
  target: Target
}

export interface AnyOption {
  label: string
  target: Target
}

export interface TreeNode {
  id: string
  question: string
  /** 恰好 2 个 */
  options: TreeNodeOption[]
  any?: AnyOption
}

export interface DishIntent {
  form?: DishForm
  staple?: Staple
  heat?: Heat
  meatRatio?: MeatRatio
  maxMinutes?: number
  acquire?: Acquire[]
}

// ---------- 天气 ----------

export interface WeatherAlert {
  type: string
  level: string
  title: string
}

export interface WeatherSnapshot {
  city: string
  /** YYYY-MM-DD */
  date: string
  temp: number
  /** 来自接口，不自算 */
  feelsLike: number
  tempMax: number
  tempMin: number
  humidity: number | null
  /** '3-4' */
  windScale: string
  /** 0–100 */
  precipProb: number
  text: string
  alerts: WeatherAlert[]
  /** ISO 8601 */
  fetchedAt: string
}

// ---------- 画像 ----------

export interface UserProfile {
  city: string | null
  commute: Commute
  coldTolerance: ColdTolerance
  scenePref: ScenePref
  officeTemp: OfficeTemp
  indoorTemp: number
  dietTags: DietTag[]
  updatedAt: string
}

// ---------- Agent ----------

/** 给 UI 直接渲染的卡片，由工具产出，不是模型生成的 */
export interface AgentCard {
  kind: 'dish' | 'outfit'
  id: string
  title: string
  subtitle: string
  tags: string[]
}

export interface TraceTurn {
  kind: 'llm' | 'tool'
  name?: string
  args?: unknown
  tokens?: { in: number; out: number }
  latencyMs: number
  /** 被 schema 校验拒绝时的原因 */
  rejected?: string
  resultSummary?: string
}

export interface AgentTrace {
  sessionId: string
  startedAt: string
  turns: TraceTurn[]
  outcome: 'ok' | 'degraded' | 'fallback'
}

export interface AgentReply {
  kind: 'text' | 'degraded'
  text?: string
  usedTools: Array<{ name: string; resultIds: string[] }>
  cards: AgentCard[]
  reason?: string
  /** 给用户看的原因（已翻成中文），reason 是给日志和排查用的机器码 */
  message?: string
  trace?: AgentTrace
}


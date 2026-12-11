import type {
  Band,
  ColdTolerance,
  Commute,
  ItemMap,
  OutfitTemplate,
  Scene,
  SeasonMode,
  Warmth,
  WeatherSnapshot,
} from '@app/shared'

export type RuleId =
  | 'H1'
  | 'H2'
  | 'H3'
  | 'H4'
  | 'H5'
  | 'H6'
  | 'H7'
  | 'H8'
  | 'H9'
  | 'H10'
  | 'H11'
  | 'H12'
  | 'H13'
  | 'H14'
  | 'H15'
  | 'H16'

export interface RuleResult {
  ok: boolean
  failures: RuleId[]
  warmth: Warmth
}

/** 降级用的容差 */
export interface OutfitTolerance {
  /** 外套差额允许误差，默认 2 */
  outer: number
  /** 室内区间放宽量，方向随模式变（见 docs/04-spec-domain.md §5.3） */
  indoorDelta: number
}

export const DEFAULT_TOLERANCE: OutfitTolerance = { outer: 2, indoorDelta: 0 }

export interface ColorInfo {
  name: string
  hex: string
  neutral: boolean
  hue: number
  lightness: number
}

export type Palette = ReadonlyMap<string, ColorInfo>

export interface OutfitCtx {
  mode: SeasonMode
  band: Band
  /** 未修正的原始体感温度 */
  tOutRow: number
  /** adjustOutdoorTemp 之后 */
  tOutEff: number
  tIn: number
  cold: ColdTolerance
  commute: Commute
  scene: Scene
  /** -1 | 0 | 1 */
  formalityBump: number
  weather: WeatherSnapshot | null
  items: ItemMap
  /** 最近 14 天穿过的模板 id */
  historyIds: string[]
  now: number
  seed: string
  /** 可选：没有调色板时跳过色系判定 */
  palette?: Palette
}

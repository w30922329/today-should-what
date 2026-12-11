import type { ColdTolerance, Commute, SeasonMode, Thickness, WeatherSnapshot } from '@app/shared'
import {
  adjustOutdoorTemp,
  bandOf,
  decideMode,
  indoorRange,
  outdoorRange,
} from '@app/domain'
import type { OutfitDetection } from './providers/vision.js'

/** 类别 × 厚薄 → 保暖分。体检的唯一映射表 */
const SCORE: Record<string, Record<Thickness, number>> = {
  上装: { 薄: 1, 中: 3, 厚: 5 },
  下装: { 薄: 2, 中: 3, 厚: 6 },
  鞋: { 薄: 1, 中: 2, 厚: 3 },
  外套: { 薄: 3, 中: 6, 厚: 9 },
}

export interface Verdict {
  target: [number, number]
  verdict: '刚好' | '偏薄' | '偏厚'
  /** 带符号：负数偏薄，正数偏厚 */
  delta: number
}

export interface CheckResponse {
  detection: OutfitDetection
  innerWarmth: number
  outerWarmth: number
  /** 天气不可用时为 null：只给室内判断 */
  mode: SeasonMode | null
  indoor: Verdict
  outdoor: Verdict | null
  degraded: boolean
  message?: string
}

function judge(value: number, [lo, hi]: [number, number]): Verdict {
  if (value < lo) return { target: [lo, hi], verdict: '偏薄', delta: value - lo }
  if (value > hi) return { target: [lo, hi], verdict: '偏厚', delta: value - hi }
  return { target: [lo, hi], verdict: '刚好', delta: 0 }
}

/** 分档太粗时用「刚好」兜住：±1 分以内不算偏差 */
function soften(v: Verdict): Verdict {
  if (v.verdict !== '刚好' && Math.abs(v.delta) <= 1) return { ...v, verdict: '刚好', delta: 0 }
  return v
}

export function evaluateCheck(
  detection: OutfitDetection,
  ctx: {
    weather: WeatherSnapshot | null
    tIn: number
    commute: Commute
    cold: ColdTolerance
  },
): CheckResponse {
  let inner = 0
  let outer = 0
  for (const item of detection.items) {
    const table = SCORE[item.category]
    if (!table) continue
    const score = table[item.thickness]
    if (item.layer === '外层') outer += score
    else inner += score
  }

  const indoor = soften(judge(inner, indoorRange(ctx.tIn, ctx.cold, ctx.commute)))
  const weak = detection.confidence < 0.4

  // 没有天气也能给室内判断：进门脱掉外套后会不会热，只跟室内温度有关
  if (!ctx.weather) {
    return {
      detection,
      innerWarmth: inner,
      outerWarmth: outer,
      mode: null,
      indoor,
      outdoor: null,
      degraded: weak,
      message: weak ? '没看清你的穿着，下面是按室内温度估的' : '没有天气数据，只判断了室内',
    }
  }

  const tOutEff = adjustOutdoorTemp(ctx.weather.feelsLike, ctx.commute)
  const mode = decideMode(tOutEff, ctx.tIn)
  const band = bandOf(tOutEff)

  const outdoorTarget = outdoorRange(band, ctx.cold)
  // 冬季看总分够不够暖；夏季看内搭会不会太厚
  const outdoorValue = mode === '夏季' ? inner : inner + outer
  const outdoor = soften(judge(outdoorValue, outdoorTarget))

  return {
    detection,
    innerWarmth: inner,
    outerWarmth: outer,
    mode,
    indoor,
    outdoor,
    degraded: weak,
    ...(weak ? { message: '没看清你的穿着，直接按天气给你推荐' } : {}),
  }
}

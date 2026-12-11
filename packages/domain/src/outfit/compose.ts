import type { Band, ItemMap, OutfitTemplate, SeasonMode } from '@app/shared'
import { computeWarmth } from '../warmth/score.js'
import { outdoorRange, outdoorMid } from '../warmth/bands.js'
import { checkTemplate } from './check.js'
import { expandSubstitutions } from './substitute.js'
import { scoreTemplate } from './score.js'
import type { OutfitCtx, OutfitTolerance } from './types.js'

export type DegradationId =
  | 'OUTER_TOL_3'
  | 'INDOOR_RELAXED'
  | 'BAND_SHIFTED'
  | 'SCENE_EXPANDED'
  | 'NEAREST_ONLY'

export interface ComposeResult {
  mode: SeasonMode
  outfits: OutfitTemplate[]
  degradations: DegradationId[]
}

const BAND_ORDER: readonly Band[] = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8']

/** 往"更宽松"的方向挪一档：冬天往暖挪（要求变低），夏天往凉挪（要求变低） */
function shiftBand(band: Band, mode: SeasonMode): Band {
  const i = BAND_ORDER.indexOf(band)
  if (i < 0) return band
  const j = mode === '冬季' ? i - 1 : i + 1
  const clamped = Math.min(BAND_ORDER.length - 1, Math.max(0, j))
  return BAND_ORDER[clamped]!
}

interface Attempt {
  tol: OutfitTolerance
  tag: DegradationId | null
  bandShift: boolean
}

const ATTEMPTS: readonly Attempt[] = [
  { tol: { outer: 2, indoorDelta: 0 }, tag: null, bandShift: false },
  { tol: { outer: 3, indoorDelta: 0 }, tag: 'OUTER_TOL_3', bandShift: false },
  { tol: { outer: 3, indoorDelta: 2 }, tag: 'INDOOR_RELAXED', bandShift: false },
  { tol: { outer: 3, indoorDelta: 2 }, tag: 'BAND_SHIFTED', bandShift: true },
]

function nearestTarget(ctx: OutfitCtx): number {
  const [lo, hi] = outdoorRange(ctx.band, ctx.cold)
  return (lo + hi) / 2
}

/**
 * 搭配组合（docs/04-spec-domain.md §5.7）。
 *
 * 三条必须遵守：
 * 1. 每次降级都记 degradations（结果页要留痕）
 * 2. 永不返回空数组
 * 3. 返回前不再做任何过滤 —— 排序即终态
 */
export function composeOutfits(
  templates: readonly OutfitTemplate[],
  items: ItemMap,
  ctx: OutfitCtx,
): ComposeResult {
  const degradations: DegradationId[] = []
  let finalCtx = ctx
  let cands: OutfitTemplate[] = []

  const runAttempts = (pool: readonly OutfitTemplate[]): { found: OutfitTemplate[]; ctx: OutfitCtx } => {
    for (const attempt of ATTEMPTS) {
      const c: OutfitCtx = attempt.bandShift
        ? { ...ctx, band: shiftBand(ctx.band, ctx.mode) }
        : ctx
      const found = pool.filter((t) => checkTemplate(t, c, attempt.tol).ok)
      if (found.length > 0) {
        if (attempt.tag) degradations.push(attempt.tag)
        return { found, ctx: c }
      }
    }
    return { found: [], ctx }
  }

  const sameScene = templates.filter((t) => t.mode === ctx.mode && t.scene === ctx.scene)
  let r = runAttempts(sameScene)
  cands = r.found
  finalCtx = r.ctx

  // 同一场景无解 → 放开场景（运动户外在极端温度带常常没有模板）
  if (cands.length === 0) {
    const anyScene = templates.filter((t) => t.mode === ctx.mode)
    r = runAttempts(anyScene)
    cands = r.found
    finalCtx = r.ctx
    if (cands.length > 0) degradations.push('SCENE_EXPANDED')
  }

  // 仍无解 → 取最接近目标中值的模板，明确标注
  if (cands.length === 0) {
    const target = nearestTarget(ctx)
    let best: OutfitTemplate | null = null
    let bestGap = Number.POSITIVE_INFINITY
    for (const t of templates) {
      const gap = Math.abs(computeWarmth(t, items).total - target)
      if (gap < bestGap) {
        bestGap = gap
        best = t
      }
    }
    degradations.push('NEAREST_ONLY')
    return { mode: ctx.mode, outfits: best ? [best] : [], degradations }
  }

  // 展开替换变体（每个变体都要重新过硬约束）
  const isValid = (t: OutfitTemplate): boolean => checkTemplate(t, finalCtx).ok
  const expanded: OutfitTemplate[] = []
  for (const t of cands) {
    for (const v of expandSubstitutions(t, items, isValid, finalCtx)) {
      if (!expanded.some((x) => x.id === v.id && x.inner.join() === v.inner.join())) expanded.push(v)
    }
  }

  const ranked = [...expanded].sort((a, b) => scoreTemplate(a, finalCtx) - scoreTemplate(b, finalCtx))

  // 第一轮：优先保证「内搭上装不重复」，看起来更像三个不同方案
  const picked: OutfitTemplate[] = []
  const usedTops = new Set<string>()
  for (const t of ranked) {
    if (picked.length >= 3) break
    const top = t.inner[0]!
    if (usedTops.has(top)) continue
    usedTops.add(top)
    picked.push(t)
  }

  // 第二轮：上装不够时补齐；但「同上衣 + 同裤子、只换鞋」不算新方案
  if (picked.length < 3) {
    for (const t of ranked) {
      if (picked.length >= 3) break
      if (picked.some((p) => p.id === t.id && p.inner.join() === t.inner.join())) continue
      if (picked.some((p) => p.inner[0] === t.inner[0] && p.inner[1] === t.inner[1])) continue
      picked.push(t)
    }
  }

  if (picked.length === 0 && ranked.length > 0) picked.push(ranked[0]!)

  return { mode: ctx.mode, outfits: picked, degradations }
}

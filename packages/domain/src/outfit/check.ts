import type { ItemMap, OutfitTemplate } from '@app/shared'
import { computeWarmth } from '../warmth/score.js'
import { indoorRange } from '../warmth/indoor.js'
import { outdoorRange, outdoorMid } from '../warmth/bands.js'
import { outerTargetDelta } from '../warmth/delta.js'
import {
  DEFAULT_TOLERANCE,
  type OutfitCtx,
  type OutfitTolerance,
  type RuleId,
  type RuleResult,
} from './types.js'

/** 高温预警下禁止的外层材质（PRD H11） */
const FUZZY_MATERIALS = new Set(['绒', '针织'])

function formalitySpan(tpl: OutfitTemplate, items: ItemMap): number {
  const values: number[] = []
  for (const id of tpl.inner) {
    const f = items.get(id)?.formality
    if (f !== undefined) values.push(f)
  }
  if (tpl.outer !== null) {
    const f = items.get(tpl.outer)?.formality
    if (f !== undefined) values.push(f)
  }
  if (values.length === 0) return 0
  return Math.max(...values) - Math.min(...values)
}

function hasDuplicateItem(tpl: OutfitTemplate): boolean {
  const all = tpl.outer === null ? [...tpl.inner] : [...tpl.inner, tpl.outer]
  return new Set(all).size !== all.length
}

/** 现有外层单品里最厚的那件 —— H4 的下界不能超过它 */
function maxOuterWarmth(items: ItemMap): number {
  let m = 0
  for (const item of items.values()) {
    if (item.role === '冬季外套' || item.role === '夏季外搭') m = Math.max(m, item.warmth)
  }
  return m
}

/**
 * 十五条硬约束的完整校验（PRD §6.6）。
 * 按 mode 选规则组，全部跑完后一次性返回失败列表 —— 不要短路，
 * 因为降级时要看是哪几条挂了。
 */
export function checkTemplate(
  tpl: OutfitTemplate,
  ctx: OutfitCtx,
  tol: OutfitTolerance = DEFAULT_TOLERANCE,
): RuleResult {
  const warmth = computeWarmth(tpl, ctx.items)
  const failures: RuleId[] = []

  const [outLo, outHi] = outdoorRange(ctx.band, ctx.cold)
  const rawIndoor = indoorRange(ctx.tIn, ctx.cold, ctx.commute)
  let inLo = rawIndoor[0]
  let inHi = rawIndoor[1]

  // 放宽方向随模式变：冬天松上界（外套已脱，宁可热），夏天松下界（外搭能加）
  if (ctx.mode === '冬季') inHi += tol.indoorDelta
  else if (ctx.mode === '夏季') inLo -= tol.indoorDelta

  const outerItem = tpl.outer === null ? undefined : ctx.items.get(tpl.outer)

  if (ctx.mode === '冬季') {
    const delta = outerTargetDelta(ctx.band, ctx.tIn)

    if (tpl.outer === null && delta >= 3) failures.push('H1')
    if (warmth.inner < inLo || warmth.inner > inHi) failures.push('H2')
    if (warmth.total < outLo) failures.push('H3')

    // H4：外套补差额。
    // 下界被「现有最厚的外套」封顶 —— 极端严寒下 Δ 会超过任何一件衣服，
    // 此时不能要求一件不存在的衣服（P0 复核 T8 时发现，见 docs F10）。
    const cap = maxOuterWarmth(ctx.items)
    const lo = Math.min(delta - tol.outer, cap)
    if (warmth.outer < lo - 1e-9 || warmth.outer > delta + tol.outer) failures.push('H4')

    // H5：室内外温差大 → 外套必须能脱。
    // PRD 原文写的是 `T_out − T_in > 8`，但那个条件只在夏季成立（模式判定后
    // 冬季分支里永远不触发），属于符号写反。正确语义是「室内明显比室外热」，
    // 即 tIn − tOutEff > 8。见 docs 变更记录 F8。
    if (ctx.tIn - ctx.tOutEff > 8) {
      const removal = outerItem?.removal
      if (removal !== '必脱' && removal !== '通常脱') failures.push('H5')
    }

    if (ctx.tIn >= 26) {
      const top = ctx.items.get(tpl.inner[0]!)
      if ((top?.warmth ?? 0) > 3) failures.push('H6')
    }
  } else if (ctx.mode === '夏季') {
    if (warmth.inner > outHi) failures.push('H7')
    if (warmth.inner + warmth.outer < inLo) failures.push('H8')
    if (outerItem && outerItem.packable !== true) failures.push('H9')

    const inMid = (rawIndoor[0] + rawIndoor[1]) / 2
    const outMid = outdoorMid(ctx.band, ctx.cold)
    if (inMid - outMid > 6 && tpl.outer === null) failures.push('H10')

    if ((ctx.weather?.tempMax ?? 0) >= 35 && outerItem && FUZZY_MATERIALS.has(outerItem.material ?? '')) {
      failures.push('H11')
    }
  } else {
    // 单层：必须先无外层，再要求总分落在室外区间
    if (tpl.outer !== null) {
      failures.push('H12')
    } else if (warmth.total < outLo || warmth.total > outHi) {
      failures.push('H12')
    }
  }

  // 公共规则
  if (formalitySpan(tpl, ctx.items) > 1) failures.push('H13')
  if (hasDuplicateItem(tpl)) failures.push('H15')

  // H16：冬天不该出现短袖内搭。
  // 规则上它可能合法（内搭 5 分正好落在室内下界），但现实里 6°C 穿短袖很怪。
  // 用 warmth === 0 识别夏季内搭，因为分值表里只有短袖/短裤/凉鞋是 0。
  const top = ctx.items.get(tpl.inner[0]!)
  if (ctx.tOutEff < 10 && top && top.warmth <= 0) failures.push('H16')

  return { ok: failures.length === 0, failures, warmth }
}

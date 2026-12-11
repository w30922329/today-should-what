import { NEUTRAL_COLORS, type ItemMap, type OutfitTemplate } from '@app/shared'
import { hashUnit } from '../util/hash.js'
import type { OutfitCtx, Palette } from './types.js'

const NEUTRAL_SET = new Set<string>(NEUTRAL_COLORS)

/** 主辅色是否冲突（PRD S1）：有彩色 > 2 种，或色相相近但明度差小（撞色） */
export function colorConflict(tpl: OutfitTemplate, palette?: Palette): boolean {
  if (!palette) return false

  const infos = tpl.colors.map((name) => palette.get(name)).filter((v): v is NonNullable<typeof v> => !!v)
  const chromatic = infos.filter((c) => !NEUTRAL_SET.has(c.name) && !c.neutral)
  if (chromatic.length > 2) return true

  for (let i = 0; i < chromatic.length; i += 1) {
    for (let j = i + 1; j < chromatic.length; j += 1) {
      const a = chromatic[i]!
      const b = chromatic[j]!
      const hueDiff = Math.abs(a.hue - b.hue)
      const lightnessDiff = Math.abs(a.lightness - b.lightness)
      if (hueDiff < 30 && lightnessDiff < 15) return true
    }
  }
  return false
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!
}

function formalityOfInner(tpl: OutfitTemplate, items: ItemMap): number {
  const values: number[] = []
  for (const id of tpl.inner) {
    const f = items.get(id)?.formality
    if (f !== undefined) values.push(f)
  }
  return values.length === 0 ? 2 : median(values)
}

const hasPrecip = (ctx: OutfitCtx): boolean => (ctx.weather?.precipProb ?? 0) >= 50

/**
 * 软约束打分，越低越优先（docs/04-spec-domain.md §5.5）。
 * 只用于排序，从不用来过滤 —— 过滤是硬约束的事。
 */
export function scoreTemplate(tpl: OutfitTemplate, ctx: OutfitCtx): number {
  let s = 0

  if (ctx.historyIds.includes(tpl.id)) s += 30
  if (tpl.scene !== ctx.scene) s += 20

  s += Math.abs(formalityOfInner(tpl, ctx.items) - (2 + ctx.formalityBump)) * 3

  if (colorConflict(tpl, ctx.palette)) s += 10

  const outerItem = tpl.outer === null ? undefined : ctx.items.get(tpl.outer)

  if (ctx.commute === '骑行') {
    if (outerItem && !outerItem.windproof) s += 8
    const top = ctx.items.get(tpl.inner[0]!)
    if (top && !top.breathable) s += 4
  }

  if (hasPrecip(ctx) && outerItem && !outerItem.waterproof) s += 6

  s += 0.5 * hashUnit(ctx.seed + tpl.id)

  return s
}

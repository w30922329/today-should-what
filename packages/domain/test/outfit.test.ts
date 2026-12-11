import { describe, expect, it } from 'vitest'
import type {
  ColdTolerance,
  Commute,
  OutfitTemplate,
  Scene,
  WeatherSnapshot,
} from '@app/shared'
import {
  adjustOutdoorTemp,
  bandOf,
  checkTemplate,
  composeOutfits,
  decideMode,
  type OutfitCtx,
} from '@app/domain'
import { ITEM_MAP, P0_TEMPLATES } from './fixtures.js'

interface CtxParams {
  tOut: number
  tIn: number
  commute: Commute
  scene?: Scene
  cold?: ColdTolerance
  weather?: WeatherSnapshot | null
  historyIds?: string[]
  formalityBump?: number
}

function makeCtx(p: CtxParams): OutfitCtx {
  const tOutEff = adjustOutdoorTemp(p.tOut, p.commute)
  return {
    mode: decideMode(tOutEff, p.tIn),
    band: bandOf(tOutEff),
    tOutRow: p.tOut,
    tOutEff,
    tIn: p.tIn,
    cold: p.cold ?? '正常',
    commute: p.commute,
    scene: p.scene ?? '通勤',
    formalityBump: p.formalityBump ?? 0,
    weather: p.weather ?? null,
    items: ITEM_MAP,
    historyIds: p.historyIds ?? [],
    now: Date.UTC(2026, 10, 29),
    seed: '2026-11-29',
  }
}

const ALL_TEMPLATES: OutfitTemplate[] = Object.values(P0_TEMPLATES)

const SCENARIOS: Array<{ key: keyof typeof P0_TEMPLATES; p: CtxParams }> = [
  { key: 'S1', p: { tOut: -5, tIn: 21, commute: '公交地铁' } },
  { key: 'S2', p: { tOut: 0, tIn: 25, commute: '公交地铁' } },
  { key: 'S3', p: { tOut: 5, tIn: 21, commute: '骑行' } },
  { key: 'S4', p: { tOut: 15, tIn: 21, commute: '步行' } },
  { key: 'S5', p: { tOut: 25, tIn: 21, commute: '公交地铁' } },
  { key: 'S6', p: { tOut: 33, tIn: 22, commute: '公交地铁' } },
  { key: 'S7', p: { tOut: -5, tIn: 25, commute: '开车' } },
]

// ---------- 七场景：checkTemplate 必须全部通过 ----------

describe('P0 七场景 —— checkTemplate', () => {
  it.each(SCENARIOS)('$key 通过全部硬约束', ({ key, p }) => {
    const ctx = makeCtx(p)
    const r = checkTemplate(P0_TEMPLATES[key]!, ctx)
    expect(r.failures).toEqual([])
    expect(r.ok).toBe(true)
  })
})

// ---------- 不变量 I4：组合出来的每一套都必须合法 ----------

describe('不变量 I4 —— composeOutfits 返回的每一套都通过 checkTemplate', () => {
  it.each(SCENARIOS)('$key', ({ p }) => {
    const ctx = makeCtx(p)
    const result = composeOutfits(ALL_TEMPLATES, ITEM_MAP, ctx)

    expect(result.mode).toBe(ctx.mode)
    expect(result.outfits.length).toBeGreaterThan(0)

    for (const tpl of result.outfits) {
      const r = checkTemplate(tpl, ctx)
      expect(r.failures, `模板 ${tpl.id} 违反 ${r.failures.join(',')}`).toEqual([])
    }
  })
})

// ---------- 不变量 I6：同输入两次结果完全相同 ----------

describe('不变量 I6 —— 确定性', () => {
  it('同 seed 同 ctx，两次组合结果一致', () => {
    const ctx = makeCtx({ tOut: 0, tIn: 25, commute: '公交地铁' })
    const a = composeOutfits(ALL_TEMPLATES, ITEM_MAP, ctx)
    const b = composeOutfits(ALL_TEMPLATES, ITEM_MAP, ctx)
    expect(a.outfits.map((o) => o.id)).toEqual(b.outfits.map((o) => o.id))
  })
})

// ---------- 降级 ----------

describe('降级链', () => {
  it('池子为空 → NEAREST_ONLY，且仍返回 1 套', () => {
    const ctx = makeCtx({ tOut: -20, tIn: 21, commute: '步行' })
    // 只给夏季模板，冬季场景必然无解
    const summerOnly = [P0_TEMPLATES.S5!, P0_TEMPLATES.S6!]
    const r = composeOutfits(summerOnly, ITEM_MAP, ctx)
    expect(r.degradations).toContain('NEAREST_ONLY')
    expect(r.outfits.length).toBe(1)
  })

  it('永不返回空数组（不变量 I3）', () => {
    const ctx = makeCtx({ tOut: -30, tIn: 21, commute: '骑行' })
    const r = composeOutfits(ALL_TEMPLATES, ITEM_MAP, ctx)
    expect(r.outfits.length).toBeGreaterThan(0)
  })

  it('有解时不带 NEAREST_ONLY 标记', () => {
    const ctx = makeCtx({ tOut: 0, tIn: 25, commute: '公交地铁' })
    const r = composeOutfits(ALL_TEMPLATES, ITEM_MAP, ctx)
    expect(r.degradations).not.toContain('NEAREST_ONLY')
  })
})

// ---------- 逐条规则单测 ----------

const tplOf = (
  id: string,
  mode: OutfitTemplate['mode'],
  inner: [string, string, string],
  outer: string | null,
): OutfitTemplate => ({ id, band: 'T6', scene: '通勤', mode, inner, outer, colors: ['灰', '黑'] })

describe('硬约束单测', () => {
  it('H13 正式度极差 > 1 → 失败', () => {
    // 衬衫3 / 短裤1 / 凉鞋1 / 薄外套2 → 极差 2
    const tpl = tplOf('bad-formality', '冬季', ['top-shirt', 'bot-shorts', 'shoe-sandal'], 'outer-thin')
    const ctx = makeCtx({ tOut: 14, tIn: 21, commute: '步行' })
    const r = checkTemplate(tpl, ctx)
    expect(r.failures).toContain('H13')
  })

  it('H15 内搭出现重复单品 → 失败', () => {
    const tpl = tplOf('dup', '冬季', ['top-longtee', 'top-longtee', 'shoe-sneaker'], 'outer-thin')
    const ctx = makeCtx({ tOut: 14, tIn: 21, commute: '步行' })
    expect(checkTemplate(tpl, ctx).failures).toContain('H15')
  })

  it('H12 单层模式带外层 → 失败', () => {
    const ctx = makeCtx({ tOut: 21, tIn: 21, commute: '步行' })
    expect(ctx.mode).toBe('单层')
    const tpl = tplOf('single-with-outer', '单层', ['top-longtee', 'bot-jeans', 'shoe-sneaker'], 'outer-thin')
    expect(checkTemplate(tpl, ctx).failures).toContain('H12')
  })

  it('H12 单层模式无外层且总分在区间 → 通过', () => {
    const ctx = makeCtx({ tOut: 21, tIn: 21, commute: '步行' })
    const tpl = tplOf('single-ok', '单层', ['top-longtee', 'bot-jeans', 'shoe-sneaker'], null)
    expect(checkTemplate(tpl, ctx).ok).toBe(true)
  })

  it('H9 夏季外搭不可收纳 → 失败', () => {
    // outer-thin 不是 packable
    const tpl = tplOf('summer-heavy', '夏季', ['top-tee', 'bot-thinpants', 'shoe-sneaker'], 'outer-thin')
    const ctx = makeCtx({ tOut: 33, tIn: 22, commute: '公交地铁' })
    expect(checkTemplate(tpl, ctx).failures).toContain('H9')
  })

  it('H6 室内 ≥26°C 且内搭上装过厚 → 失败', () => {
    const tpl = tplOf('warm-office', '冬季', ['top-sweater', 'bot-jeans', 'shoe-sneaker'], 'outer-downheavy')
    const ctx = makeCtx({ tOut: -5, tIn: 27, commute: '开车' })
    expect(ctx.tIn).toBe(27)
    expect(checkTemplate(tpl, ctx).failures).toContain('H6')
  })

  it('H2 内搭超出室内区间上界 → 失败', () => {
    // 毛衣5 + 加绒裤6 + 靴3 = 14，室内 25°C 区间 [3,6]
    const tpl = tplOf('overdress', '冬季', ['top-sweater', 'bot-fleece', 'shoe-boot'], 'outer-down')
    const ctx = makeCtx({ tOut: 0, tIn: 25, commute: '公交地铁' })
    expect(checkTemplate(tpl, ctx).failures).toContain('H2')
  })

  it('H1 冬季该有外套却没有 → 失败', () => {
    const ctx = makeCtx({ tOut: -5, tIn: 21, commute: '公交地铁' })
    const tpl = tplOf('no-outer', '冬季', ['top-longtee', 'bot-jeans', 'shoe-sneaker'], null)
    expect(checkTemplate(tpl, ctx).failures).toContain('H1')
  })

  it('H16 冬天不出现短袖内搭', () => {
    // 6°C 室外，内搭 短袖0+牛仔裤3+运动鞋2 = 5，落在室内区间下界，规则上合法
    const ctx = makeCtx({ tOut: 5, tIn: 21, commute: '公交地铁' })
    const tpl = tplOf('tee-in-winter', '冬季', ['top-tee', 'bot-jeans', 'shoe-sneaker'], 'outer-downheavy')
    expect(checkTemplate(tpl, ctx).failures).toContain('H16')
  })

  it('H16 只对 10°C 以下生效', () => {
    const ctx = makeCtx({ tOut: 20, tIn: 21, commute: '步行' })
    const tpl = tplOf('tee-in-warm', '单层', ['top-tee', 'bot-thinpants', 'shoe-sneaker'], null)
    expect(checkTemplate(tpl, ctx).failures).not.toContain('H16')
  })
})

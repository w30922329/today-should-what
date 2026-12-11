import { describe, expect, it } from 'vitest'
import type { Band, Commute, SeasonMode } from '@app/shared'
import {
  adjustOutdoorTemp,
  bandOf,
  computeWarmth,
  decideMode,
  indoorRange,
  outerTargetDelta,
  outdoorRange,
} from '@app/domain'
import { P0_TEMPLATES } from './fixtures.js'
import { ITEM_MAP } from './fixtures.js'

interface P0Case {
  id: string
  label: string
  tOut: number
  tIn: number
  commute: Commute
  expect: {
    mode: SeasonMode
    band: Band
    tOutEff: number
    inner: number
    outer: number
    total: number
    indoorRange: [number, number]
    delta?: number
    outerTol?: number
  }
}

/**
 * P0-A 七场景（docs/01-poc/01-warmth-calibration.md）
 *
 * 这里验证的是「判定前置条件」：模式、温度带、三档分值、区间归属。
 * checkTemplate 落地后，同一批用例会再加一条 ok === true 的断言。
 */
const CASES: P0Case[] = [
  {
    id: 'S1',
    label: '−5°C / 21°C 办公室 / 公交地铁',
    tOut: -5,
    tIn: 21,
    commute: '公交地铁',
    expect: {
      mode: '冬季',
      band: 'T7',
      tOutEff: -4,
      inner: 7,
      outer: 11,
      total: 18,
      indoorRange: [5, 8],
      delta: 11,
      outerTol: 0,
    },
  },
  {
    id: 'S2',
    label: '0°C / 25°C 暖气很足 / 公交地铁',
    tOut: 0,
    tIn: 25,
    commute: '公交地铁',
    expect: {
      mode: '冬季',
      band: 'T6',
      tOutEff: 1,
      inner: 5,
      outer: 9,
      total: 14,
      indoorRange: [3, 6],
      delta: 9.5,
      outerTol: 0.5,
    },
  },
  {
    id: 'S3',
    label: '5°C / 21°C / 骑行（体感修正 −3）',
    tOut: 5,
    tIn: 21,
    commute: '骑行',
    expect: {
      mode: '冬季',
      band: 'T6',
      tOutEff: 2,
      inner: 7,
      outer: 7,
      total: 14,
      indoorRange: [4, 7],
      delta: 7.5,
      outerTol: 0.5,
    },
  },
  {
    id: 'S4',
    label: '15°C / 21°C / 步行（小温差，最容易不出外套）',
    tOut: 15,
    tIn: 21,
    commute: '步行',
    expect: {
      mode: '冬季',
      band: 'T4',
      tOutEff: 14,
      inner: 7,
      outer: 3,
      total: 10,
      indoorRange: [5, 8],
      delta: 2.5,
      outerTol: 0.5,
    },
  },
  {
    id: 'S5',
    label: '25°C / 21°C 空调 / 公交地铁（夏季模式）',
    tOut: 25,
    tIn: 21,
    commute: '公交地铁',
    expect: {
      mode: '夏季',
      band: 'T2',
      tOutEff: 26,
      inner: 4,
      outer: 2,
      total: 6,
      indoorRange: [5, 8],
    },
  },
  {
    id: 'S6',
    label: '33°C / 22°C 空调 / 公交地铁（v0 曾无解）',
    tOut: 33,
    tIn: 22,
    commute: '公交地铁',
    expect: {
      mode: '夏季',
      band: 'T1',
      tOutEff: 34,
      inner: 4,
      outer: 1,
      total: 5,
      indoorRange: [4.5, 7.5],
    },
  },
  {
    id: 'S7',
    label: '−5°C / 25°C 暖气 / 开车（体感修正 +2）',
    tOut: -5,
    tIn: 25,
    commute: '开车',
    expect: {
      mode: '冬季',
      band: 'T7',
      tOutEff: -3,
      inner: 6,
      outer: 11,
      total: 17,
      indoorRange: [3, 6],
      delta: 13,
      // P0 记录里 S7 用的是「羽绒 9」，但 v1 表下 Δ=13，
      // 只有最厚的 11 分外套才落在 ±2 内。这是 v1 的一处行为变化，见 §发现。
      outerTol: 2,
    },
  },
]

describe('P0-A 七场景', () => {
  it.each(CASES)('$id $label', (c) => {
    const tOutEff = adjustOutdoorTemp(c.tOut, c.commute)
    const band = bandOf(tOutEff)
    const mode = decideMode(tOutEff, c.tIn)

    expect(tOutEff).toBeCloseTo(c.expect.tOutEff, 10)
    expect(band).toBe(c.expect.band)
    expect(mode).toBe(c.expect.mode)

    const tpl = P0_TEMPLATES[c.id]!
    const w = computeWarmth(tpl, ITEM_MAP)
    expect(w.inner).toBeCloseTo(c.expect.inner, 10)
    expect(w.outer).toBeCloseTo(c.expect.outer, 10)
    expect(w.total).toBeCloseTo(c.expect.total, 10)

    const [lo, hi] = outdoorRange(band, '正常')
    const ind = indoorRange(c.tIn, '正常', c.commute)
    expect(ind[0]).toBeCloseTo(c.expect.indoorRange[0], 10)
    expect(ind[1]).toBeCloseTo(c.expect.indoorRange[1], 10)

    if (mode === '冬季') {
      // H2 内搭落在室内区间（双界）
      expect(w.inner).toBeGreaterThanOrEqual(ind[0])
      expect(w.inner).toBeLessThanOrEqual(ind[1])

      // H3 只卡下界（略暖可接受）
      expect(w.total).toBeGreaterThanOrEqual(lo)

      // H4 外套匹配差额，允许 ±2
      const delta = outerTargetDelta(band, c.tIn)
      expect(delta).toBeCloseTo(c.expect.delta!, 10)
      expect(Math.abs(w.outer - delta)).toBeLessThanOrEqual(c.expect.outerTol ?? 2)
    } else {
      // H7 内搭不超室外上界
      expect(w.inner).toBeLessThanOrEqual(hi)
      // H8 内搭 + 外搭 ≥ 室内下界
      expect(w.inner + w.outer).toBeGreaterThanOrEqual(ind[0])
    }
  })

  it('S7 在 v1 表下必须用最厚外套 —— Δ 超过了常规外套分值', () => {
    const delta = outerTargetDelta('T7', 25)
    expect(delta).toBeCloseTo(13, 10)
    // 羽绒 9 已经不够（差 4 > 2），只有厚羽绒 11 落在 ±2 内
    expect(Math.abs(9 - delta)).toBeGreaterThan(2)
    expect(Math.abs(11 - delta)).toBeLessThanOrEqual(2)
  })
})

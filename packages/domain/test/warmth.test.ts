import { describe, expect, it } from 'vitest'
import {
  adjustOutdoorTemp,
  bandOf,
  computeWarmth,
  decideMode,
  indoorMid,
  indoorMidNoSit,
  indoorRange,
  outerTargetDelta,
  outdoorRange,
} from '@app/domain'
import { DomainError } from '@app/domain'
import { ITEM_MAP, P0_TEMPLATES } from './fixtures.js'

// ---------- §3.1 bandOf ----------

describe('bandOf — 左闭右开，14 个边界值', () => {
  const cases: Array<[number, string]> = [
    [30, 'T1'],
    [29.9, 'T2'],
    [24, 'T2'],
    [23.9, 'T3'],
    [18, 'T3'],
    [17.9, 'T4'],
    [12, 'T4'],
    [11.9, 'T5'],
    [6, 'T5'],
    [5.9, 'T6'],
    [0, 'T6'],
    [-0.1, 'T7'],
    [-8, 'T7'],
    [-8.1, 'T8'],
  ]

  it.each(cases)('%s°C → %s', (t, band) => {
    expect(bandOf(t)).toBe(band)
  })

  it('0 归 T6 不是 T7（最容易写反的一处）', () => {
    expect(bandOf(0)).toBe('T6')
    expect(bandOf(-0.0001)).toBe('T7')
  })
})

// ---------- §3.2 outdoorRange ----------

describe('outdoorRange', () => {
  it('怕冷两端 +1', () => {
    expect(outdoorRange('T6', '怕冷')).toEqual([11, 17])
  })

  it('怕热两端 −1，下界钳位到 0', () => {
    expect(outdoorRange('T1', '怕热')).toEqual([0, 4])
  })

  it('正常不变', () => {
    expect(outdoorRange('T4', '正常')).toEqual([6, 10])
  })
})

// ---------- §3.3 / §3.4 indoor ----------

describe('indoorMid', () => {
  it('21°C 正常 = 6.5（含久坐 +1）', () => {
    expect(indoorMid(21, '正常')).toBeCloseTo(6.5, 10)
  })

  it('18 / 25 与文档表一致', () => {
    expect(indoorMid(18, '正常')).toBeCloseTo(8.0, 10)
    expect(indoorMid(25, '正常')).toBeCloseTo(4.5, 10)
  })

  it('怕冷 +1，怕热 −1', () => {
    expect(indoorMid(21, '怕冷')).toBeCloseTo(7.5, 10)
    expect(indoorMid(21, '怕热')).toBeCloseTo(5.5, 10)
  })

  it('超出 16–28 被钳位', () => {
    expect(indoorMid(10, '正常')).toBeCloseTo(indoorMid(16, '正常'), 10)
    expect(indoorMid(40, '正常')).toBeCloseTo(indoorMid(28, '正常'), 10)
  })
})

describe('indoorRange', () => {
  it('21°C 正常步行 = [5.0, 8.0]', () => {
    expect(indoorRange(21, '正常', '步行')).toEqual([5, 8])
  })

  it('骑行额外 −1（运动产热）', () => {
    expect(indoorRange(21, '正常', '骑行')).toEqual([4, 7])
  })

  it('开车不额外调整', () => {
    expect(indoorRange(21, '正常', '开车')).toEqual([5, 8])
  })
})

describe('indoorMidNoSit', () => {
  it('21°C = 5.5，比 indoorMid 少 1 分', () => {
    expect(indoorMidNoSit(21)).toBeCloseTo(5.5, 10)
    expect(indoorMid(21, '正常') - indoorMidNoSit(21)).toBeCloseTo(1, 10)
  })

  it('25°C = 3.5', () => {
    expect(indoorMidNoSit(25)).toBeCloseTo(3.5, 10)
  })
})

// ---------- §3.6 / §3.7 mode ----------

describe('adjustOutdoorTemp', () => {
  it.each([
    ['骑行', -3],
    ['步行', -1],
    ['公交地铁', 1],
    ['开车', 2],
  ] as const)('%s 修正 %s', (commute, delta) => {
    expect(adjustOutdoorTemp(10, commute)).toBe(10 + delta)
  })
})

describe('decideMode — 边界 ±2', () => {
  it('d = −2 → 单层', () => {
    expect(decideMode(19, 21)).toBe('单层')
  })
  it('d = −2.1 → 冬季', () => {
    expect(decideMode(18.9, 21)).toBe('冬季')
  })
  it('d = 2 → 单层', () => {
    expect(decideMode(23, 21)).toBe('单层')
  })
  it('d = 2.1 → 夏季', () => {
    expect(decideMode(23.1, 21)).toBe('夏季')
  })
})

// ---------- §3.8 computeWarmth ----------

describe('computeWarmth', () => {
  it('内搭三件求和，外套单独计', () => {
    const w = computeWarmth(P0_TEMPLATES.S1!, ITEM_MAP)
    expect(w).toEqual({ inner: 7, outer: 11, total: 18 })
  })

  it('outer 为 null 时 outer = 0', () => {
    const tpl = { ...P0_TEMPLATES.S4!, outer: null }
    const w = computeWarmth(tpl, ITEM_MAP)
    expect(w.outer).toBe(0)
    expect(w.total).toBe(w.inner)
  })

  it('缺 item 抛 MISSING_ITEM', () => {
    const tpl = { ...P0_TEMPLATES.S1!, outer: 'not-exist' }
    expect(() => computeWarmth(tpl, ITEM_MAP)).toThrowError(DomainError)
    try {
      computeWarmth(tpl, ITEM_MAP)
    } catch (e) {
      expect((e as DomainError).code).toBe('MISSING_ITEM')
    }
  })

  it('内搭件数不为 3 抛 BAD_TEMPLATE', () => {
    const tpl = { ...P0_TEMPLATES.S1!, inner: ['top-tee', 'bot-jeans'] as never }
    try {
      computeWarmth(tpl, ITEM_MAP)
      throw new Error('should have thrown')
    } catch (e) {
      expect((e as DomainError).code).toBe('BAD_TEMPLATE')
    }
  })
})

// ---------- §3.9 outerTargetDelta ----------

describe('outerTargetDelta', () => {
  it('T7 + 21°C 室内 = 11.0', () => {
    expect(outerTargetDelta('T7', 21)).toBeCloseTo(11, 10)
  })

  it('T6 + 25°C 室内 = 9.5', () => {
    expect(outerTargetDelta('T6', 25)).toBeCloseTo(9.5, 10)
  })

  it('T4 + 21°C 室内 = 2.5（P0 发现 F4：用含久坐的 mid 会算成 1，导致不出外套）', () => {
    expect(outerTargetDelta('T4', 21)).toBeCloseTo(2.5, 10)
  })
})

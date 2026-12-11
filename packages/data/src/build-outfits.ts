import {
  ALL_BANDS,
  type Band,
  type Commute,
  type Item,
  type OutfitTemplate,
  type Scene,
  type SeasonMode,
} from '@app/shared'
import {
  adjustOutdoorTemp,
  bandOf,
  checkTemplate,
  computeWarmth,
  decideMode,
  outdoorRange,
  type OutfitCtx,
} from '@app/domain'
import { ITEMS, ITEM_MAP } from './items.js'

/**
 * 72 套模板的生成器（8 带 × 3 场景 × 3 套）。
 *
 * 为什么用规则生成而不是手写：
 * 手写 72 套要逐套核对十五条硬约束，几乎必然出错，而且错了不会报错。
 * 这里让 checkTemplate 当过滤器 —— 生成的每一套**在构造时就已合法**。
 *
 * 代价：合法 ≠ 好看。这一版解决"能不能穿"，审美仍需人工过一遍
 * （docs/02-data-model.md §7.2 V9 + PRD §10.1 人工抽检）。
 */

/** 每个温度带的代表温度，用于构造校验上下文 */
const BAND_TEMP: Record<Band, number> = {
  T1: 32,
  T2: 26,
  T3: 20,
  T4: 15,
  T5: 9,
  T6: 3,
  T7: -4,
  T8: -12,
}

const T_IN = 21
const COMMUTE: Commute = '公交地铁'

const SCENES: readonly Scene[] = ['通勤', '休闲', '运动户外']

interface Pool {
  tops: string[]
  bots: string[]
  shoes: string[]
}

/**
 * 按场合分池。池子刻意放宽（含短袖、短裤、凉鞋），
 * 由 checkTemplate 去筛 —— 池子窄了会出现"某个温度带凑不出 3 套"，
 * 第一次生成时就撞到了（T1 通勤只有 1 套）。
 */
const POOLS: Record<Scene, Pool> = {
  通勤: {
    tops: ['top-tee', 'top-shirt', 'top-thinknit', 'top-sweater'],
    bots: ['bot-thinpants', 'bot-slacks', 'bot-jeans'],
    shoes: ['shoe-sneaker', 'shoe-boot'],
  },
  休闲: {
    tops: ['top-tee', 'top-longtee', 'top-hoodie'],
    bots: ['bot-thinpants', 'bot-jeans'],
    shoes: ['shoe-sneaker'],
  },
  运动户外: {
    tops: ['top-tee', 'top-longtee', 'top-hoodie'],
    bots: ['bot-shorts', 'bot-thinpants', 'bot-sweatpants'],
    shoes: ['shoe-sneaker', 'shoe-sandal'],
  },
}

function outersFor(mode: SeasonMode): (string | null)[] {
  if (mode === '单层') return [null]
  const role = mode === '冬季' ? '冬季外套' : '夏季外搭'
  return ITEMS.filter((i) => i.role === role).map((i) => i.id)
}

function item(id: string): Item {
  const found = ITEM_MAP.get(id)
  if (!found) throw new Error(`未知单品 ${id}`)
  return found
}

function makeCtx(band: Band, tOut: number, mode: SeasonMode): OutfitCtx {
  return {
    mode,
    band,
    tOutRow: tOut,
    tOutEff: adjustOutdoorTemp(tOut, COMMUTE),
    tIn: T_IN,
    cold: '正常',
    commute: COMMUTE,
    scene: '通勤',
    formalityBump: 0,
    weather: null,
    items: ITEM_MAP,
    historyIds: [],
    now: Date.UTC(2026, 10, 29),
    seed: 'build',
  }
}

export function buildOutfits(): OutfitTemplate[] {
  const out: OutfitTemplate[] = []

  for (const band of ALL_BANDS) {
    const tOut = BAND_TEMP[band]
    const tOutEff = adjustOutdoorTemp(tOut, COMMUTE)
    if (bandOf(tOutEff) !== band) {
      throw new Error(`代表温度 ${tOut}°C 落到了 ${bandOf(tOutEff)}，期望 ${band}`)
    }
    const mode = decideMode(tOutEff, T_IN)
    const ctx = makeCtx(band, tOut, mode)
    const [outLo, outHi] = outdoorRange(band, '正常')
    const targetMid = (outLo + outHi) / 2
    const outers = outersFor(mode)

    for (const scene of SCENES) {
      const pool = POOLS[scene]
      const candidates: OutfitTemplate[] = []

      for (const top of pool.tops) {
        for (const bot of pool.bots) {
          for (const shoe of pool.shoes) {
            for (const outer of outers) {
              const tpl: OutfitTemplate = {
                id: `${band}-${scene}`,
                band,
                scene,
                mode,
                inner: [top, bot, shoe],
                outer,
                colors: [item(top).colors[0]!, item(bot).colors[0]!],
              }
              if (checkTemplate(tpl, ctx).ok) candidates.push(tpl)
            }
          }
        }
      }

      // 按"距目标中值最近"排序，让三套覆盖不同的保暖档位
      candidates.sort(
        (a, b) =>
          Math.abs(computeWarmth(a, ITEM_MAP).total - targetMid) -
          Math.abs(computeWarmth(b, ITEM_MAP).total - targetMid),
      )

      const picked: OutfitTemplate[] = []
      const seenInner = new Set<string>()
      const seenTop = new Set<string>()

      // 第一轮：优先让 3 套用不同的内搭上装，这样看起来才是三个方案而不是三双鞋
      for (const c of candidates) {
        if (picked.length >= 3) break
        if (seenTop.has(c.inner[0])) continue
        seenTop.add(c.inner[0])
        seenInner.add(`${c.inner.join('|')}#${c.outer ?? 'none'}`)
        picked.push(c)
      }

      // 第二轮：上装不够 3 件时用其余组合补齐
      for (const c of candidates) {
        if (picked.length >= 3) break
        const key = `${c.inner.join('|')}#${c.outer ?? 'none'}`
        if (seenInner.has(key)) continue
        seenInner.add(key)
        picked.push(c)
      }

      if (picked.length < 3) {
        throw new Error(
          `${band}/${scene}（${mode}）只筛出 ${picked.length} 套，不足 3 套。` +
            `说明该温度带的模板池或分值表有缺口。`,
        )
      }

      picked.forEach((tpl, i) => {
        out.push({ ...tpl, id: `${band}-${scene}-${String(i + 1).padStart(2, '0')}` })
      })
    }
  }

  return out
}

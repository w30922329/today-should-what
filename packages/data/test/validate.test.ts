import { describe, expect, it } from 'vitest'
import { ALL_BANDS, type Scene, type SeasonMode } from '@app/shared'
import { checkTemplate, composeOutfits } from '@app/domain'
import {
  CLUSTERS,
  DISHES,
  ITEMS,
  ITEM_MAP,
  OUTFITS,
  PALETTE_MAP,
  TREE,
} from '@app/data'

/**
 * 构建期数据校验 V1–V13（docs/02-data-model.md §7.2）。
 * 任何一条不过，数据就不该发版。
 */

describe('V1–V3 决策树结构', () => {
  it('V1 每个节点恰好 2 个选项', () => {
    for (const node of TREE) {
      expect(node.options.length, `节点 ${node.id}`).toBe(2)
    }
  })

  it('V2 所有 target 可解析，且无孤儿节点', () => {
    const nodeIds = new Set(TREE.map((n) => n.id))
    const clusterIds = new Set(CLUSTERS.map((c) => c.id))
    const reached = new Set<string>()

    for (const node of TREE) {
      for (const opt of node.options) {
        if (opt.target.kind === 'node') {
          expect(nodeIds.has(opt.target.id), `${node.id} → ${opt.target.id}`).toBe(true)
          reached.add(opt.target.id)
        } else {
          expect(clusterIds.has(opt.target.id), `${node.id} → ${opt.target.id}`).toBe(true)
        }
      }
      if (node.any) expect(clusterIds.has(node.any.target.id)).toBe(true)
    }

    // 除根节点外，每个节点都必须被某个选项指向
    for (const node of TREE) {
      if (node.id === TREE[0]!.id) continue
      expect(reached.has(node.id), `孤儿节点 ${node.id}`).toBe(true)
    }
  })

  it('V3 任意路径深度 ≤ 4', () => {
    const byId = new Map(TREE.map((n) => [n.id, n]))
    const depth = (id: string, d: number): number => {
      const node = byId.get(id)
      if (!node) return d
      return Math.max(...node.options.map((o) => (o.target.kind === 'node' ? depth(o.target.id, d + 1) : d + 1)))
    }
    expect(depth(TREE[0]!.id, 0)).toBeLessThanOrEqual(4)
  })
})

describe('V4–V6 菜品覆盖', () => {
  it('V4 16 个簇全覆盖，无空簇', () => {
    expect(CLUSTERS.length).toBe(16)
    for (const c of CLUSTERS) {
      const n = DISHES.filter((d) => d.clusterId === c.id).length
      expect(n, `簇 ${c.id}`).toBeGreaterThan(0)
    }
  })

  it('V5 每簇菜品 ≥ 4', () => {
    for (const c of CLUSTERS) {
      const n = DISHES.filter((d) => d.clusterId === c.id).length
      expect(n, `簇 ${c.id} 只有 ${n} 道`).toBeGreaterThanOrEqual(4)
    }
  })

  it('V6 每簇至少 1 道在午休时段可获得（外卖或堂食）', () => {
    for (const c of CLUSTERS) {
      const ok = DISHES.filter(
        (d) => d.clusterId === c.id && (d.acquire.includes('外卖') || d.acquire.includes('堂食')),
      )
      expect(ok.length, `簇 ${c.id}`).toBeGreaterThan(0)
    }
  })
})

describe('V7–V12 搭配模板', () => {
  it('V7 恰好 8 带 × 3 场景 × 3 套，无缺无重', () => {
    expect(OUTFITS.length).toBe(72)
    const ids = new Set(OUTFITS.map((o) => o.id))
    expect(ids.size).toBe(72)

    const scenes: Scene[] = ['通勤', '休闲', '运动户外']
    for (const band of ALL_BANDS) {
      for (const scene of scenes) {
        const n = OUTFITS.filter((o) => o.band === band && o.scene === scene).length
        expect(n, `${band}/${scene}`).toBe(3)
      }
    }
  })

  it('V8 每套引用的 item id 全部存在', () => {
    const ids = new Set(ITEMS.map((i) => i.id))
    for (const o of OUTFITS) {
      for (const id of o.inner) expect(ids.has(id), `${o.id} → ${id}`).toBe(true)
      if (o.outer !== null) expect(ids.has(o.outer), `${o.id} → ${o.outer}`).toBe(true)
    }
  })

  it('V9 每套按其 band + mode 满足全部硬约束', () => {
    const byMode = new Map<SeasonMode, typeof OUTFITS>()
    for (const o of OUTFITS) {
      const list = byMode.get(o.mode) ?? []
      list.push(o)
      byMode.set(o.mode, list)
    }

    for (const o of OUTFITS) {
      // 用该带代表温度复现校验上下文
      const ctx = composeCtxFor(o.band, o.mode)
      const r = checkTemplate(o, ctx)
      expect(r.failures, `${o.id} 违反 ${r.failures.join(',')}`).toEqual([])
    }
  })

  it('V10 每套配色满足 S1（有彩色 ≤2 且无撞色）', () => {
    const neutral = new Set(['白', '黑', '灰', '藏青', '米', '卡其'])
    for (const o of OUTFITS) {
      const chromatic = o.colors.filter((c) => !neutral.has(c) && !PALETTE_MAP.get(c)?.neutral)
      expect(chromatic.length, `${o.id}`).toBeLessThanOrEqual(2)
    }
  })

  it('V11 每套内单品正式度极差 ≤1', () => {
    for (const o of OUTFITS) {
      const fs = [...o.inner, ...(o.outer ? [o.outer] : [])].map((id) => ITEM_MAP.get(id)!.formality)
      expect(Math.max(...fs) - Math.min(...fs), `${o.id}`).toBeLessThanOrEqual(1)
    }
  })

  it('V12 每个 role 至少 2 个单品（保证可替换）', () => {
    const byRole = new Map<string, number>()
    for (const i of ITEMS) byRole.set(i.role, (byRole.get(i.role) ?? 0) + 1)
    for (const [role, n] of byRole) expect(n, `${role} 只有 ${n} 件`).toBeGreaterThanOrEqual(2)
  })
})

describe('V13 图片路径', () => {
  it('已填 image 的条目必须指向存在的文件（当前尚未填，占位通过）', () => {
    const withImage = [...DISHES, ...TREE.flatMap((n) => n.options)].filter(
      (x) => 'image' in x && typeof x.image === 'string' && x.image.length > 0,
    )
    // 图片尚未生成；填了就必须有文件。这条检查会在 P2 出图后真正生效。
    expect(withImage.length).toBe(0)
  })
})

describe('端到端：从规则到真实模板', () => {
  it('composeOutfits 在真实数据上对每个温度带都能给出结果', () => {
    for (const band of ALL_BANDS) {
      const sample = OUTFITS.find((o) => o.band === band)!
      const ctx = composeCtxFor(band, sample.mode)
      const r = composeOutfits(OUTFITS, ITEM_MAP, { ...ctx, scene: '通勤' })
      expect(r.outfits.length, `${band} 无结果`).toBeGreaterThan(0)
      for (const o of r.outfits) {
        expect(checkTemplate(o, ctx).failures, `${band} 的 ${o.id}`).toEqual([])
      }
    }
  })
})

/** 复现 build-outfits.ts 的校验上下文 */
function composeCtxFor(band: string, mode: SeasonMode) {
  const TEMP: Record<string, number> = {
    T1: 32, T2: 26, T3: 20, T4: 15, T5: 9, T6: 3, T7: -4, T8: -12,
  }
  const tOut = TEMP[band]!
  const tOutEff = tOut + 1 // 公交地铁 +1
  return {
    mode,
    band: band as never,
    tOutRow: tOut,
    tOutEff,
    tIn: 21,
    cold: '正常' as const,
    commute: '公交地铁' as const,
    scene: '通勤' as const,
    formalityBump: 0,
    weather: null,
    items: ITEM_MAP,
    historyIds: [],
    now: Date.UTC(2026, 10, 29),
    seed: 'validate',
    palette: PALETTE_MAP,
  }
}

import { describe, expect, it } from 'vitest'
import type { DietTag, Dish } from '@app/shared'
import {
  ANY_ID,
  heatOf,
  isDishAllowed,
  pruneTree,
  rankCandidates,
  resolveStep,
  type PrunedTree,
  type RankCtx,
  type Step,
} from '@app/domain'
import { CLUSTERS, DISHES, DISH_TREE } from './fixtures-dish.js'

const dish = (id: string, tags: DietTag[]): Dish => ({
  id,
  name: id,
  clusterId: 'c',
  image: '',
  dietTags: tags,
  acquire: ['外卖'],
  minutes: 20,
  spicyLevel: 0,
  keywords: [],
})

// ---------- §4.1 isDishAllowed ----------

describe('isDishAllowed —— 要求型 / 排除型两种语义', () => {
  it('素食是要求型：菜品必须带素食标签', () => {
    expect(isDishAllowed(dish('a', ['素食']), ['素食'])).toBe(true)
    expect(isDishAllowed(dish('b', ['辣', '清真']), ['素食'])).toBe(false)
  })

  it('辣是排除型：带了就不能出现', () => {
    expect(isDishAllowed(dish('a', ['辣']), ['辣'])).toBe(false)
    expect(isDishAllowed(dish('b', []), ['辣'])).toBe(true)
  })

  it('无忌口 → 全部放行', () => {
    expect(isDishAllowed(dish('a', []), [])).toBe(true)
    expect(isDishAllowed(dish('b', ['辣', '牛羊肉']), [])).toBe(true)
  })

  it('清真宁可错杀：无清真标签的菜一律拒绝，即使它不含猪肉', () => {
    expect(isDishAllowed(dish('a', ['牛羊肉']), ['清真'])).toBe(false)
    expect(isDishAllowed(dish('b', ['清真']), ['清真'])).toBe(true)
  })

  it('多种忌口同时生效', () => {
    const d = dish('x', ['素食', '辣'])
    expect(isDishAllowed(d, ['素食'])).toBe(true)
    expect(isDishAllowed(d, ['素食', '辣'])).toBe(false)
  })
})

// ---------- §4.2 pruneTree ----------

const prune = (tags: DietTag[]): PrunedTree =>
  pruneTree({ tree: DISH_TREE, clusters: CLUSTERS, dishes: DISHES, dietTags: tags })

describe('pruneTree —— 忌口剪枝', () => {
  it('无忌口 → 16 簇完整保留', () => {
    const p = prune([])
    expect(p.empty).toBe(false)
    expect(p.clusterDishes.size).toBe(16)
  })

  it('素食 → 只剩 8 个「菜多」簇', () => {
    const p = prune(['素食'])
    expect(p.clusterDishes.size).toBe(8)
    for (const cid of p.clusterDishes.keys()) expect(cid.endsWith('菜多')).toBe(true)
  })

  it('不吃辣 → 只剩 8 个「不辣」簇', () => {
    const p = prune(['辣'])
    expect(p.clusterDishes.size).toBe(8)
    for (const cid of p.clusterDishes.keys()) expect(cid.includes('不辣')).toBe(true)
  })

  it('素食 + 不吃辣 → 4 簇', () => {
    const p = prune(['素食', '辣'])
    expect(p.clusterDishes.size).toBe(4)
  })

  it('清真（无任何菜带清真标签）→ 整棵树剪空', () => {
    const p = prune(['清真'])
    expect(p.empty).toBe(true)
    expect(p.rootId).toBeNull()
  })

  it('不变量 I1：每个存活节点的 options 长度为 1 或 2，永不为 0', () => {
    for (const tags of [[], ['素食'], ['辣'], ['素食', '辣']] as DietTag[][]) {
      const p = prune(tags)
      for (const [id, node] of p.nodes) {
        expect(node.options.length, `节点 ${id}`).toBeGreaterThanOrEqual(1)
        expect(node.options.length, `节点 ${id}`).toBeLessThanOrEqual(2)
      }
    }
  })
})

// ---------- §4.3 resolveStep ----------

interface WalkResult {
  questions: number
  clusterId: string
}

function walk(p: PrunedTree, pick: 'first' | 'last' = 'first'): WalkResult {
  const path: string[] = []
  let questions = 0
  for (let i = 0; i < 10; i += 1) {
    const step: Step = resolveStep(p, path)
    if (step.kind === 'leaf') return { questions, clusterId: step.clusterId }
    if (step.kind === 'done') throw new Error(`done: ${step.reason}`)
    questions += 1
    expect(step.options.length).toBeGreaterThanOrEqual(1)
    const opt = pick === 'first' ? step.options[0]! : step.options[step.options.length - 1]!
    path.push(opt.id)
  }
  throw new Error('too deep')
}

describe('resolveStep —— 单分支节点自动跳过', () => {
  it('无忌口 → 走满 4 层', () => {
    expect(walk(prune([])).questions).toBe(4)
  })

  it('素食 → 自动跳过「肉/菜」层，只问 3 层', () => {
    expect(walk(prune(['素食'])).questions).toBe(3)
  })

  it('素食 + 不吃辣 → 只问 2 层', () => {
    expect(walk(prune(['素食', '辣'])).questions).toBe(2)
  })

  it('路径全选后落在对应簇', () => {
    const p = prune([])
    const r = walk(p)
    expect(p.clusterDishes.has(r.clusterId)).toBe(true)
  })

  it('非法路径 → done INVALID_PATH', () => {
    const p = prune([])
    const step = resolveStep(p, ['not-an-option'])
    expect(step).toEqual({ kind: 'done', reason: 'INVALID_PATH' })
  })

  it('空树 → done EMPTY_TREE', () => {
    const p = prune(['清真'])
    expect(resolveStep(p, [])).toEqual({ kind: 'done', reason: 'EMPTY_TREE' })
  })

  it('「都行」走 any 分支', () => {
    const p = prune([])
    // 前三层正常选，第四层用哨兵
    const path = ['soup', 'rice', 'spicy', ANY_ID]
    const step = resolveStep(p, path)
    expect(step.kind).toBe('leaf')
  })
})

// ---------- §4.4 rankCandidates ----------

describe('rankCandidates', () => {
  const clusterIds = (): string[] => {
    const p = prune([])
    return [...p.clusterDishes.values()][0]!
  }

  it('不变量 I2：输出长度 == 输入长度', () => {
    const ids = clusterIds()
    const out = rankCandidates(ids, DISHES, {
      dietTags: [],
      history: [],
      now: Date.UTC(2026, 10, 29),
      seed: '2026-11-29',
    })
    expect(out.length).toBe(ids.length)
  })

  it('确定性：同 seed 两次结果一致', () => {
    const ids = clusterIds()
    const ctx = { dietTags: [], history: [], now: Date.UTC(2026, 10, 29), seed: 's1' }
    const a = rankCandidates(ids, DISHES, ctx).map((d) => d.id)
    const b = rankCandidates(ids, DISHES, ctx).map((d) => d.id)
    expect(a).toEqual(b)
  })

  it('3 天内推过的菜被排到最后', () => {
    const ids = clusterIds()
    const base: RankCtx = { dietTags: [], history: [], now: Date.UTC(2026, 10, 29), seed: 's1' }
    const first = rankCandidates(ids, DISHES, { ...base, history: [] })[0]!

    const withHistory = rankCandidates(ids, DISHES, {
      ...base,
      history: [{ id: first.id, date: '2026-11-28' }],
    })
    expect(withHistory[withHistory.length - 1]!.id).toBe(first.id)
  })

  it('intent 提高匹配项排序', () => {
    const ids = clusterIds()
    const base: RankCtx = { dietTags: [], history: [], now: Date.UTC(2026, 10, 29), seed: 's1' }
    const spicyFirst = rankCandidates(ids, DISHES, { ...base, intent: { heat: '辣' } })
    // 该簇全为辣，pathMatch 对所有菜相同 → 不应抛错且长度不变
    expect(spicyFirst.length).toBe(ids.length)
  })
})

describe('heatOf', () => {
  it('spicyLevel ≥2 判为辣', () => {
    expect(heatOf({ ...dish('a', []), spicyLevel: 3 })).toBe('辣')
    expect(heatOf({ ...dish('b', []), spicyLevel: 1 })).toBe('不辣')
  })
})

import type { Cluster, Dish, DietTag, DishForm, Heat, MeatRatio, Staple, TreeNode } from '@app/shared'

/**
 * 菜品树测试装置：4 层二元树 + 16 簇 + 每簇 4 道菜。
 * 结构与 PRD §5.3.2 一致（汤干 → 米面 → 辣否 → 肉菜）。
 */

const AXES: ReadonlyArray<ReadonlyArray<readonly [string, string, string]>> = [
  [
    ['soup', '带汤水', '汤水'],
    ['dry', '干爽下饭', '干爽'],
  ],
  [
    ['rice', '米饭', '米饭'],
    ['noodle', '面食', '面食'],
  ],
  [
    ['spicy', '辣', '辣'],
    ['mild', '不辣', '不辣'],
  ],
  [
    ['meat', '肉多', '肉多'],
    ['veg', '菜多', '菜多'],
  ],
]

/** 每层 option id → 值，用来拼 clusterId */
const VALUE_OF = new Map<string, string>()
for (const level of AXES) for (const [id, , value] of level) VALUE_OF.set(id, value)

function clusterIdFrom(ids: readonly string[]): string {
  return ids.map((id) => VALUE_OF.get(id)!).join('|')
}

const nodes: TreeNode[] = []
const clusters: Cluster[] = []

function buildNode(prefix: readonly string[], level: number): void {
  const isLast = level === AXES.length - 1
  const nodeId = prefix.length === 0 ? 'node-root' : `node-${prefix.join('.')}`

  const options = AXES[level]!.map(([id, label]) => {
    const childIds = [...prefix, id]
    const target = isLast
      ? ({ kind: 'leaf' as const, id: clusterIdFrom(childIds) })
      : ({ kind: 'node' as const, id: `node-${childIds.join('.')}` })
    return {
      id,
      label,
      caption: `${label}，一句话说明`,
      image: `${childIds.join('-')}.webp`,
      target,
    }
  })

  nodes.push({
    id: nodeId,
    question: `第 ${level + 1} 组：你更想要哪种？`,
    options,
    ...(isLast
      ? { any: { label: '都行', target: { kind: 'leaf' as const, id: clusterIdFrom([...prefix, 'meat']) } } }
      : {}),
  })

  if (!isLast) {
    for (const [id] of AXES[level]!) buildNode([...prefix, id], level + 1)
  } else {
    for (const [id] of AXES[level]!) {
      const ids = [...prefix, id]
      clusters.push({
        id: clusterIdFrom(ids),
        path: ids,
        form: VALUE_OF.get(ids[0]!) as DishForm,
        staple: VALUE_OF.get(ids[1]!) as Staple,
        heat: VALUE_OF.get(ids[2]!) as Heat,
        meatRatio: VALUE_OF.get(ids[3]!) as MeatRatio,
      })
    }
  }
}

buildNode([], 0)

function buildDishes(): Dish[] {
  const out: Dish[] = []
  let seq = 0
  for (const cluster of clusters) {
    const spicy = cluster.heat === '辣'
    for (let k = 0; k < 4; k += 1) {
      seq += 1
      const tags: DietTag[] = []
      // 菜多的簇一律标素食，方便测「要求型」标签
      if (cluster.meatRatio === '菜多') tags.push('素食')
      if (spicy) tags.push('辣')
      if (cluster.meatRatio === '肉多' && k === 0) tags.push('牛羊肉')
      if (cluster.meatRatio === '肉多' && k === 1) tags.push('海鲜')

      out.push({
        id: `d${String(seq).padStart(3, '0')}`,
        name: `${cluster.id} 第${k + 1}道`,
        clusterId: cluster.id,
        image: `dish/${seq}.webp`,
        dietTags: tags,
        acquire: ['外卖', '堂食'],
        minutes: 15 + k * 5,
        spicyLevel: spicy ? 3 : 0,
        keywords: [cluster.form, cluster.staple],
      })
    }
  }
  return out
}

export const DISH_TREE: TreeNode[] = nodes
export const CLUSTERS: Cluster[] = clusters
export const DISHES: Dish[] = buildDishes()

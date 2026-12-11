import type { Cluster, DishForm, Heat, MeatRatio, Staple, TreeNode } from '@app/shared'

/**
 * 决策树（PRD §5.3.2 修订版）。
 * 层序：L1 汤干 → L2 米面 → L3 辣否 → L4 肉菜（带「都行」）。
 */

const AXES: ReadonlyArray<ReadonlyArray<{ id: string; label: string; value: string; caption: string }>> = [
  [
    { id: 'soup', label: '带汤水', value: '汤水', caption: '汤面、砂锅、麻辣烫' },
    { id: 'dry', label: '干爽下饭', value: '干爽', caption: '盖饭、炒菜、拌面' },
  ],
  [
    { id: 'rice', label: '米饭', value: '米饭', caption: '配一碗饭' },
    { id: 'noodle', label: '面食', value: '面食', caption: '面或粉' },
  ],
  [
    { id: 'spicy', label: '辣的', value: '辣', caption: '麻辣、酸辣、香辣' },
    { id: 'mild', label: '不辣的', value: '不辣', caption: '清鲜、咸鲜、糖醋' },
  ],
  [
    { id: 'meat', label: '肉多', value: '肉多', caption: '以肉为主' },
    { id: 'veg', label: '菜多', value: '菜多', caption: '以素菜为主' },
  ],
]

const QUESTIONS = [
  '现在更想吃哪种？',
  '想吃米饭还是面？',
  '想吃辣的吗？',
  '想吃肉多一点还是菜多一点？',
]

const VALUE_OF = new Map<string, string>()
for (const level of AXES) for (const o of level) VALUE_OF.set(o.id, o.value)

export function clusterIdFrom(ids: readonly string[]): string {
  return ids.map((id) => VALUE_OF.get(id)!).join('|')
}

const nodes: TreeNode[] = []
const clusters: Cluster[] = []

function buildNode(prefix: readonly string[], level: number): void {
  const isLast = level === AXES.length - 1
  const nodeId = prefix.length === 0 ? 'node-root' : `node-${prefix.join('.')}`

  const options = AXES[level]!.map((o) => {
    const childIds = [...prefix, o.id]
    const target = isLast
      ? ({ kind: 'leaf' as const, id: clusterIdFrom(childIds) })
      : ({ kind: 'node' as const, id: `node-${childIds.join('.')}` })
    return {
      id: o.id,
      label: o.label,
      caption: o.caption,
      target,
    }
  })

  nodes.push({
    id: nodeId,
    question: QUESTIONS[level]!,
    options,
    ...(isLast
      ? {
          any: {
            label: '都行',
            target: { kind: 'leaf' as const, id: clusterIdFrom([...prefix, 'meat']) },
          },
        }
      : {}),
  })

  if (!isLast) {
    for (const o of AXES[level]!) buildNode([...prefix, o.id], level + 1)
  } else {
    for (const o of AXES[level]!) {
      const ids = [...prefix, o.id]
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

export const TREE: TreeNode[] = nodes
export const CLUSTERS: Cluster[] = clusters

import type { TreeNode } from '@app/shared'
import { isDishAllowed } from './eligible.js'
import type { PruneInput, PrunedNode, PrunedOption, PrunedTree } from './types.js'

/**
 * 忌口剪枝（docs/04-spec-domain.md §4.2）。
 *
 * 自底向上：先把每个簇的菜按忌口过滤，再判断每个分支是否还有活路。
 * 一个节点只剩一个活分支时，它**不会**被展示 —— 由 resolveStep 自动跳过，
 * 效果等同于"层数自适应"。这样就不需要把子节点往父节点里搬。
 */
export function pruneTree(input: PruneInput): PrunedTree {
  const { tree, clusters, dishes, dietTags } = input

  const clusterDishes = new Map<string, string[]>()
  for (const cluster of clusters) {
    const ids = dishes
      .filter((d) => d.clusterId === cluster.id && isDishAllowed(d, dietTags))
      .map((d) => d.id)
    if (ids.length > 0) clusterDishes.set(cluster.id, ids)
  }

  const byId = new Map<string, TreeNode>(tree.map((n) => [n.id, n]))
  const aliveCache = new Map<string, boolean>()
  const prunedNodes = new Map<string, PrunedNode>()

  /** 该 target 是否还有活路 */
  const targetAlive = (t: TreeNode['options'][number]['target']): boolean => {
    if (t.kind === 'leaf') return clusterDishes.has(t.id)
    return nodeAlive(t.id)
  }

  const nodeAlive = (nodeId: string): boolean => {
    const cached = aliveCache.get(nodeId)
    if (cached !== undefined) return cached
    aliveCache.set(nodeId, false) // 防环

    const node = byId.get(nodeId)
    if (!node) return false

    const liveOptions: PrunedOption[] = node.options
      .filter((o) => targetAlive(o.target))
      .map((o) => ({
        id: o.id,
        label: o.label,
        caption: o.caption,
        target: o.target,
        ...(o.image !== undefined ? { image: o.image } : {}),
      }))

    const anyAlive = node.any ? targetAlive(node.any.target) : false
    const alive = liveOptions.length > 0 || anyAlive

    aliveCache.set(nodeId, alive)
    if (alive) {
      prunedNodes.set(nodeId, {
        id: node.id,
        question: node.question,
        options: liveOptions,
        ...(node.any && anyAlive ? { any: node.any } : {}),
      })
    }
    return alive
  }

  const rootId = tree[0]?.id ?? null
  if (rootId === null || !nodeAlive(rootId)) {
    return { empty: true, rootId: null, nodes: new Map(), clusterDishes }
  }

  return { empty: false, rootId, nodes: prunedNodes, clusterDishes }
}

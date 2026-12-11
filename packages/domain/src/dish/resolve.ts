import type { Target } from '@app/shared'
import type { PrunedTree, Step } from './types.js'

/** "都行" 的哨兵 id —— 选项本身没有 id，用一个保留字表示 */
export const ANY_ID = '__any__'

const MAX_HOPS = 8

/**
 * 沿已选路径推到下一步（docs/04-spec-domain.md §4.3）。
 *
 * 只有一个活分支的节点会被**自动跳过**，不展示成"只能选一个"的页面。
 * 这是"忌口剪枝后层数变浅"的实现方式（PRD §5.3.3）。
 */
export function resolveStep(pruned: PrunedTree, path: readonly string[]): Step {
  if (pruned.empty || pruned.rootId === null) {
    return { kind: 'done', reason: 'EMPTY_TREE' }
  }

  let nodeId = pruned.rootId
  let cursor = 0

  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const node = pruned.nodes.get(nodeId)
    if (!node) return { kind: 'done', reason: 'INVALID_PATH' }

    let target: Target

    if (node.options.length === 1 && !node.any) {
      // 单选题：不问，直接往下
      target = node.options[0]!.target
    } else if (cursor < path.length) {
      const chosenId = path[cursor]!
      cursor += 1
      const chosen =
        chosenId === ANY_ID ? node.any : node.options.find((o) => o.id === chosenId)
      if (!chosen) return { kind: 'done', reason: 'INVALID_PATH' }
      target = chosen.target
    } else {
      return {
        kind: 'question',
        nodeId: node.id,
        question: node.question,
        options: node.options,
        ...(node.any ? { any: node.any } : {}),
      }
    }

    if (target.kind === 'leaf') return { kind: 'leaf', clusterId: target.id }
    nodeId = target.id
  }

  return { kind: 'done', reason: 'MAX_DEPTH' }
}

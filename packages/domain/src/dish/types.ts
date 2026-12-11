import type { AnyOption, Cluster, Dish, DietTag, TreeNode } from '@app/shared'

export interface PrunedOption {
  id: string
  label: string
  caption: string
  image?: string
  target: TreeNode['options'][number]['target']
}

export interface PrunedNode {
  id: string
  question: string
  /** 只保留存活的分支；长度 1 或 2 */
  options: PrunedOption[]
  any?: AnyOption
}

export interface PrunedTree {
  empty: boolean
  rootId: string | null
  nodes: Map<string, PrunedNode>
  /** clusterId → 可用 dishId[] */
  clusterDishes: Map<string, string[]>
}

export interface PruneInput {
  tree: TreeNode[]
  clusters: Cluster[]
  dishes: Dish[]
  dietTags: DietTag[]
}

export type Step =
  | {
      kind: 'question'
      nodeId: string
      question: string
      options: PrunedOption[]
      any?: AnyOption
    }
  | { kind: 'leaf'; clusterId: string }
  | { kind: 'done'; reason: 'EMPTY_TREE' | 'INVALID_PATH' | 'MAX_DEPTH' }

export interface RankCtx {
  dietTags: DietTag[]
  /** 最近 14 天 */
  history: Array<{ id: string; date: string }>
  /** 毫秒时间戳，注入 */
  now: number
  intent?: import('@app/shared').DishIntent
  seed: string
}

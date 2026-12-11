import type { Dish, Heat } from '@app/shared'
import { hashUnit } from '../util/hash.js'
import type { RankCtx } from './types.js'

const DAY_MS = 86_400_000

/** Dish 没有 heat 字段 —— 从 spicyLevel 派生（cluster.heat 只用于分类） */
export function heatOf(dish: Dish): Heat {
  return dish.spicyLevel >= 2 ? '辣' : '不辣'
}

function daysAgo(now: number, dateStr: string): number {
  const t = Date.parse(`${dateStr}T00:00:00Z`)
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY
  return Math.floor((now - t) / DAY_MS)
}

function pathMatch(dish: Dish, intent: RankCtx['intent']): number {
  if (!intent) return 0
  let m = 0
  if (intent.heat && heatOf(dish) === intent.heat) m += 1
  if (intent.maxMinutes && dish.minutes <= intent.maxMinutes) m += 1
  if (intent.acquire && intent.acquire.some((a) => dish.acquire.includes(a))) m += 1
  return m
}

function historyPenalty(dish: Dish, ctx: RankCtx): number {
  const hit = ctx.history.find((h) => h.id === dish.id)
  if (!hit) return 0
  const d = daysAgo(ctx.now, hit.date)
  if (d <= 3) return 1000
  if (d <= 14) return 100
  return 0
}

/**
 * 簇内候选排序，升序（分数低的在前）（docs/04-spec-domain.md §4.4）。
 *
 * 不变量 I2：输出长度 == 输入长度。**排序阶段不再过滤**，
 * 忌口已经在 pruneTree 做完了。
 */
export function rankCandidates(
  clusterDishIds: readonly string[],
  allDishes: readonly Dish[],
  ctx: RankCtx,
): Dish[] {
  const byId = new Map(allDishes.map((d) => [d.id, d]))

  const scored = clusterDishIds
    .map((id) => byId.get(id))
    .filter((d): d is Dish => d !== undefined)
    .map((dish) => ({
      dish,
      score:
        historyPenalty(dish, ctx) -
        10 * pathMatch(dish, ctx.intent) +
        0.5 * hashUnit(ctx.seed + dish.id),
    }))

  scored.sort((a, b) => a.score - b.score)
  return scored.map((s) => s.dish)
}

import type { ColdTolerance, Commute } from '@app/shared'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/**
 * 室内目标保暖分中值。
 * 公式已含「久坐 +1」：6.5 − 0.5×(t − 21)，在 21°C 时为 6.5 = 5.5 + 1。
 * 唯一事实来源，禁止在别处再写一次偏移（docs/02-data-model.md §9 规则 D2）。
 */
export function indoorMid(tIn: number, cold: ColdTolerance): number {
  const t = clamp(tIn, 16, 28)
  let mid = 6.5 - 0.5 * (t - 21)
  if (cold === '怕冷') mid += 1
  else if (cold === '怕热') mid -= 1
  return mid
}

/**
 * 内搭目标区间。
 * 骑行额外 −1：运动产热，内搭应按更薄一档配（P0 发现 F6）。
 * 注意这与 §3.5 adjustOutdoorTemp 的温度修正是两件事，不能合并。
 */
export function indoorRange(
  tIn: number,
  cold: ColdTolerance,
  commute: Commute,
): [number, number] {
  let mid = indoorMid(tIn, cold)
  if (commute === '骑行') mid -= 1
  return [mid - 1.5, mid + 1.5]
}

/**
 * 不含久坐补偿的室内中值，只用于计算外套差额 Δ。
 * 不含怕冷怕热：这两项在 W_out 与 W_in 上同向偏移，做差时抵消。
 *
 * 用含久坐的 indoorMid 去算 Δ 会让差额偏小，
 * 15°C 这种小温差就算不出外套了（P0 发现 F4）。
 */
export function indoorMidNoSit(tIn: number): number {
  const t = clamp(tIn, 16, 28)
  return 5.5 - 0.5 * (t - 21)
}

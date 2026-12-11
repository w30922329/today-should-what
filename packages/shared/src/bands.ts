import type { Band } from './enums.js'

/**
 * 温度带边界（PRD §6.5.6）。
 * 左闭右开：bandOf(0) === 'T6'，bandOf(-0.1) === 'T7'。
 *
 * 实现在 packages/domain/src/warmth/bands.ts，阈值只在这里定义一次。
 */
export const BAND_THRESHOLDS: ReadonlyArray<readonly [Band, number]> = [
  ['T1', 30],
  ['T2', 24],
  ['T3', 18],
  ['T4', 12],
  ['T5', 6],
  ['T6', 0],
  ['T7', -8],
] as const

/** 室外目标保暖区间 [lo, hi]，闭区间（PRD §6.5.6 v1 表） */
export const OUTDOOR_RANGES: Readonly<Record<Band, readonly [number, number]>> = {
  T1: [0, 5],
  T2: [2, 7],
  T3: [4, 8],
  T4: [6, 10],
  T5: [8, 13],
  T6: [10, 16],
  T7: [13, 20],
  T8: [17, 26],
} as const

/** 温度带可读名，用于结果页文案 */
export const BAND_LABELS: Readonly<Record<Band, string>> = {
  T1: '酷热',
  T2: '炎热',
  T3: '热',
  T4: '舒适',
  T5: '微凉',
  T6: '冷',
  T7: '寒冷',
  T8: '严寒',
} as const

export const ALL_BANDS: readonly Band[] = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8']

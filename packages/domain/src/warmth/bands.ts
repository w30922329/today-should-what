import {
  BAND_THRESHOLDS,
  OUTDOOR_RANGES,
  type Band,
  type ColdTolerance,
} from '@app/shared'

/**
 * 温度带判定。左闭右开。
 * bandOf(0) === 'T6'（不是 T7）—— 这是最容易写反的边界。
 */
export function bandOf(t: number): Band {
  for (const [band, threshold] of BAND_THRESHOLDS) {
    if (t >= threshold) return band
  }
  return 'T8'
}

/** 怕冷 +1 / 怕热 −1；下界钳位到 0（负的保暖需求无意义） */
export function outdoorRange(band: Band, cold: ColdTolerance): [number, number] {
  const raw = OUTDOOR_RANGES[band]
  const d = cold === '怕冷' ? 1 : cold === '怕热' ? -1 : 0
  return [Math.max(0, raw[0] + d), raw[1] + d]
}

/** 区间中值，用于算外套差额与最近距离兜底 */
export function outdoorMid(band: Band, cold: ColdTolerance = '正常'): number {
  const [lo, hi] = outdoorRange(band, cold)
  return (lo + hi) / 2
}

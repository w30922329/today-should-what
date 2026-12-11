import type { Band } from '@app/shared'
import { outdoorMid } from './bands.js'
import { indoorMidNoSit } from './indoor.js'

/**
 * 外套应该补上的差额：室外中值 − 室内中值（不含久坐）。
 *
 * 示例：T7（[13,20]，mid 16.5）、tIn 21（noSit 5.5）→ Δ = 11.0
 */
export function outerTargetDelta(band: Band, tIn: number): number {
  return outdoorMid(band, '正常') - indoorMidNoSit(tIn)
}

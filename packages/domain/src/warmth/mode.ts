import { COMMUTE_TEMP_OFFSET, type Commute, type SeasonMode } from '@app/shared'

/**
 * 冬 / 单层 / 夏 三模式判定（PRD §6.5.3）。
 * 边界：d = ±2 算单层，|d| > 2 才切换。
 * 阈值取 ±2 而非 ±1，本身已经是一层死区滞回（R12）。
 */
export function decideMode(tOutEff: number, tIn: number): SeasonMode {
  const d = tOutEff - tIn
  if (d < -2) return '冬季'
  if (d > 2) return '夏季'
  return '单层'
}

/**
 * 通勤方式对室外体感温度的修正（PRD §6.2）。
 * 只作用于 T_out，不作用于内搭——骑行对内搭是另一条规则（indoorRange）。
 */
export function adjustOutdoorTemp(tOut: number, commute: Commute): number {
  return tOut + COMMUTE_TEMP_OFFSET[commute]
}

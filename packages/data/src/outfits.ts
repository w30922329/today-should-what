import type { OutfitTemplate } from '@app/shared'
import { buildOutfits } from './build-outfits.js'

/**
 * 72 套搭配模板（8 带 × 3 场景 × 3 套）。
 *
 * 由 buildOutfits() 在模块加载时按规则推导 —— 每一套都已通过 §6.6 的
 * 十五条硬约束，否则加载即抛错。审美需人工再过一遍（见 build-outfits.ts 注释）。
 */
export const OUTFITS: OutfitTemplate[] = buildOutfits()

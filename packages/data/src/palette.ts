import type { ColorInfo } from '@app/domain'

/**
 * 调色板（docs/02-data-model.md §5.4）。
 * neutral = true 的六色与 PRD S1 的中性色清单严格一致：
 * 白 / 黑 / 灰 / 藏青 / 米 / 卡其。
 */
export const PALETTE: ColorInfo[] = [
  { name: '白', hex: '#FFFFFF', neutral: true, hue: 0, lightness: 100 },
  { name: '米', hex: '#F5F0E6', neutral: true, hue: 40, lightness: 92 },
  { name: '卡其', hex: '#C3B091', neutral: true, hue: 40, lightness: 63 },
  { name: '灰', hex: '#9AA0A6', neutral: true, hue: 210, lightness: 63 },
  { name: '藏青', hex: '#1F2A44', neutral: true, hue: 220, lightness: 20 },
  { name: '黑', hex: '#1A1A1A', neutral: true, hue: 0, lightness: 10 },

  { name: '驼', hex: '#C19A6B', neutral: false, hue: 32, lightness: 59 },
  { name: '棕', hex: '#6B4A2F', neutral: false, hue: 27, lightness: 30 },
  { name: '酒红', hex: '#7B2D3B', neutral: false, hue: 350, lightness: 33 },
  { name: '墨绿', hex: '#2F4F3E', neutral: false, hue: 147, lightness: 25 },
  { name: '牛仔蓝', hex: '#3B5F8A', neutral: false, hue: 213, lightness: 40 },
  { name: '姜黄', hex: '#D9A441', neutral: false, hue: 40, lightness: 55 },
  { name: '浅粉', hex: '#E8B4B8', neutral: false, hue: 355, lightness: 81 },
  { name: '橙', hex: '#E8743B', neutral: false, hue: 18, lightness: 57 },
]

export const PALETTE_MAP: Map<string, ColorInfo> = new Map(PALETTE.map((c) => [c.name, c]))

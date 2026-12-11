import type { ItemMap, OutfitTemplate } from '@app/shared'
import type { OutfitCtx } from './types.js'

const MAX_VARIANTS = 4

/**
 * 确定性替换（PRD D16 / docs/04-spec-domain.md §5.6）。
 * 只在该槽位的同 role 单品里换，且必须重新通过硬约束 ——
 * 这是「替换不破坏合法性」的保证（不变量 I4）。
 */
export function expandSubstitutions(
  tpl: OutfitTemplate,
  items: ItemMap,
  isValid: (t: OutfitTemplate) => boolean,
  ctx: OutfitCtx,
): OutfitTemplate[] {
  const out: OutfitTemplate[] = [tpl]
  const slots = [0, 1, 2] as const

  for (const slot of slots) {
    const current = items.get(tpl.inner[slot]!)
    if (!current) continue

    for (const cand of items.values()) {
      if (out.length >= MAX_VARIANTS) return out
      if (cand.id === current.id) continue
      // C1 同层
      if (cand.role !== current.role) continue
      // C2 同正式度
      if (cand.formality !== current.formality) continue
      // C3 分值相近
      if (Math.abs(cand.warmth - current.warmth) > 1) continue

      const inner = [...tpl.inner] as [string, string, string]
      inner[slot] = cand.id
      const next: OutfitTemplate = { ...tpl, inner }

      if (!isValid(next)) continue

      // C4 / C5：配色相容由 checkTemplate 之外的 S1 判定承担；
      // 没有调色板时跳过（ctx.palette 缺失即视为可用）。
      if (ctx.palette) {
        const names = new Set<string>([...tpl.colors])
        if (names.size > 0 && !ctx.palette.has(tpl.colors[0]!)) continue
      }

      out.push(next)
    }
  }

  return out
}

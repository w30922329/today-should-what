const FNV_OFFSET = 2166136261
const FNV_PRIME = 16777619
const TWO32 = 4294967296

/**
 * 确定性哈希 → [0, 1)。
 * 用来替代 Math.random：同一天同一输入必得同一结果（docs/04-spec-domain.md §2.3）。
 */
export function hashUnit(seed: string): number {
  let h = FNV_OFFSET
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, FNV_PRIME) >>> 0
  }
  return h / TWO32
}

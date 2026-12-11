import { AVOID_DIET_TAGS, REQUIREMENT_DIET_TAGS, type DietTag, type Dish } from '@app/shared'

const REQUIREMENT = new Set<string>(REQUIREMENT_DIET_TAGS)
const AVOID = new Set<string>(AVOID_DIET_TAGS)

/**
 * 忌口过滤 —— 全项目最容易实现错的一个函数（docs/04-spec-domain.md §4.1）。
 *
 * DietTag 有两种方向相反的语义：
 *   要求型（素食 / 清真）：用户选中 ⇒ 菜品**必须**带这个标签
 *   排除型（辣 / 牛羊肉 / 海鲜 / 内脏 / 香菜）：用户选中 ⇒ 菜品**不得**带这个标签
 *
 * 用一套逻辑处理两种语义，素食用户会拿到一桌肉。
 */
export function isDishAllowed(dish: Dish, userTags: readonly DietTag[]): boolean {
  for (const tag of userTags) {
    if (REQUIREMENT.has(tag)) {
      if (!dish.dietTags.includes(tag)) return false
    } else if (AVOID.has(tag)) {
      if (dish.dietTags.includes(tag)) return false
    }
    // 两端集合都不认识的标签忽略，不阻断
  }
  return true
}

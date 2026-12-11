import type { Acquire, DietTag, Dish } from '@app/shared'
import { CLUSTERS } from './tree.js'

/**
 * 菜品池：16 簇 × 6 道 = 96 道（PRD §5.8 要求 90–120）。
 *
 * 标签规则（与 domain 的两种语义对应）：
 * - 菜多的簇 → 全部标「素食」（要求型）
 * - 辣的簇   → 全部标「辣」（排除型）
 * - 肉多的簇 → 第 1 道标「牛羊肉 + 清真」，第 2 道标「海鲜」
 *   因此清真用户仍有 8 个簇可选，不会是空树
 */
const NAMES: Record<string, string[]> = {
  '汤水|米饭|辣|肉多': ['水煮牛肉片饭', '泡椒牛肉汤饭', '麻辣香锅配饭', '番茄牛腩煲', '酸汤肥牛饭', '酸菜鱼配饭'],
  '汤水|米饭|辣|菜多': ['麻辣烫配饭', '酸辣汤泡饭', '酸汤蔬菜煲', '番茄酸辣汤饭', '香辣菌菇汤饭', '泡菜豆腐汤饭'],
  '汤水|米饭|不辣|肉多': ['萝卜牛腩饭', '排骨玉米汤饭', '猪肚鸡饭', '砂锅粥', '鱼片粥', '鸡汤饭'],
  '汤水|米饭|不辣|菜多': ['菌菇汤饭', '蔬菜粥', '豆腐煲配饭', '南瓜浓汤饭', '番茄蛋汤饭', '山药排骨汤饭'],
  '汤水|面食|辣|肉多': ['辣牛肉面', '酸辣粉', '重庆小面', '肥肠面', '酸汤鱼片面', '香辣鸡杂面'],
  '汤水|面食|辣|菜多': ['酸辣蔬菜面', '番茄酸辣面', '酸汤粉', '麻辣素面', '泡椒菌菇面', '酸辣白菜面'],
  '汤水|面食|不辣|肉多': ['清汤牛肉面', '馄饨', '鸡汤面', '猪骨拉面', '三鲜面', '排骨面'],
  '汤水|面食|不辣|菜多': ['阳春面', '豆腐蔬菜面', '素汤面', '菌菇汤面', '番茄鸡蛋面', '菠菜面'],
  '干爽|米饭|辣|肉多': ['小炒牛肉饭', '辣子鸡饭', '宫保鸡丁饭', '回锅肉饭', '水煮牛肉饭', '干锅鸡饭'],
  '干爽|米饭|辣|菜多': ['麻婆豆腐饭', '干锅花菜饭', '鱼香茄子饭', '辣炒年糕饭', '干煸豆角饭', '香辣土豆丝饭'],
  '干爽|米饭|不辣|肉多': ['黑椒牛柳饭', '卤肉饭', '白切鸡饭', '糖醋里脊饭', '可乐鸡翅饭', '红烧肉饭'],
  '干爽|米饭|不辣|菜多': ['番茄炒蛋饭', '蛋炒饭', '地三鲜饭', '蒜蓉西兰花饭', '木耳炒蛋饭', '家常豆腐饭'],
  '干爽|面食|辣|肉多': ['牛肉拌面', '担担面', '油泼面', '红油抄手', '燃面', '香辣肉丝拌面'],
  '干爽|面食|辣|菜多': ['干拌面', '凉皮（辣）', '红油素面', '麻辣拌', '香辣凉面', '干煸豆角拌面'],
  '干爽|面食|不辣|肉多': ['咖喱牛肉拌面', '葱油拌面', '卤面', '肉丝炒面', '三鲜炒面', '炸酱面'],
  '干爽|面食|不辣|菜多': ['炒面', '凉面（不辣）', '素拌面', '蔬菜炒面', '麻酱拌面', '香菇青菜面'],
}

const ACQUIRE_SETS: Acquire[][] = [
  ['外卖', '堂食'],
  ['外卖', '堂食'],
  ['自己做', '外卖'],
  ['外卖'],
  ['堂食'],
  ['自己做', '堂食'],
]

/** 按菜名词根推断食材类忌口，比「肉多簇的第二道菜就标海鲜」靠谱得多 */
const MEAT_WORDS = /[牛羊]/u
const SEAFOOD_WORDS = /[鱼虾蟹贝蛤螺]/u
const OFFAL_WORDS = /[肠肚肝腰杂]/u

function inferTags(name: string, spicy: boolean, veg: boolean): DietTag[] {
  const tags: DietTag[] = []
  if (veg) tags.push('素食')
  if (spicy) tags.push('辣')
  if (!veg) {
    const isMeat = MEAT_WORDS.test(name)
    if (isMeat) {
      tags.push('牛羊肉')
      // 牛羊肉多半可清真；这是近似，建数据时需要人工核对
      tags.push('清真')
    }
    if (SEAFOOD_WORDS.test(name)) tags.push('海鲜')
    if (OFFAL_WORDS.test(name)) tags.push('内脏')
  }
  return tags
}

function buildDishes(): Dish[] {
  const out: Dish[] = []
  let seq = 0

  for (const cluster of CLUSTERS) {
    const names = NAMES[cluster.id]
    if (!names) throw new Error(`缺少簇的菜名：${cluster.id}`)

    const spicy = cluster.heat === '辣'
    const veg = cluster.meatRatio === '菜多'

    names.forEach((name, k) => {
      seq += 1
      out.push({
        id: `d${String(seq).padStart(3, '0')}`,
        name,
        clusterId: cluster.id,
        dietTags: inferTags(name, spicy, veg),
        acquire: ACQUIRE_SETS[k % ACQUIRE_SETS.length]!,
        minutes: 15 + ((k * 5) % 30),
        spicyLevel: spicy ? (k === 0 ? 2 : 3) : 0,
        keywords: [cluster.form, cluster.staple, ...name.split('')],
      })
    })
  }

  return out
}

export const DISHES: Dish[] = buildDishes()
export const DISH_MAP: Map<string, Dish> = new Map(DISHES.map((d) => [d.id, d]))

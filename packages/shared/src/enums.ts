/**
 * 枚举定义 — 唯一定义处（见 docs/02-data-model.md §2）
 * 以中文常量字符串作为字面量类型：数据文件要人手工编写，中文比英文更直接。
 * 代价是拼写必须严格，靠构建期 zod 校验兜住。
 */

// ---------- 穿搭 ----------

export type SeasonMode = '冬季' | '单层' | '夏季'

export type Scene = '通勤' | '休闲' | '运动户外'

/** 决定分数怎么加：前三个进 innerWarmth，后两个进 outerWarmth */
export type LayerRole = '内搭上装' | '内搭下装' | '内搭鞋' | '冬季外套' | '夏季外搭'

export type Removal = '必脱' | '通常脱' | '通常不脱' | '无'

export type Pattern = '纯色' | '条纹' | '格纹' | '印花' | 'LOGO'

export type Commute = '步行' | '骑行' | '公交地铁' | '开车'

export type ColdTolerance = '怕冷' | '正常' | '怕热'

export type OfficeTemp = '偏冷' | '正常' | '偏热'

export type ScenePref = '通勤为主' | '休闲为主' | '都要'

export type Thickness = '薄' | '中' | '厚'

export type ItemMaterial = '棉' | '针织' | '绒' | '化纤' | '皮革' | '牛仔'

// ---------- 菜品 ----------

export type DietTag = '辣' | '牛羊肉' | '海鲜' | '内脏' | '香菜' | '素食' | '清真'

export type Acquire = '自己做' | '外卖' | '堂食'

export type DishForm = '汤水' | '干爽'

export type Staple = '米饭' | '面食'

export type Heat = '辣' | '不辣'

export type MeatRatio = '肉多' | '菜多' | '均衡'

// ---------- 温度带 ----------

export type Band = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7' | 'T8'

// ---------- 常量 ----------

/**
 * 忌口标签的两种语义（这是最容易实现错的地方，见 docs/04-spec-domain.md §4.1）：
 * - 要求型：用户选中 ⇒ 菜品必须带这个标签
 * - 排除型：用户选中 ⇒ 菜品不得带这个标签
 */
export const REQUIREMENT_DIET_TAGS = ['素食', '清真'] as const
export const AVOID_DIET_TAGS = ['辣', '牛羊肉', '海鲜', '内脏', '香菜'] as const

/** 中性色：不计入"有彩色 ≤2"的限制（PRD S1） */
export const NEUTRAL_COLORS = ['白', '黑', '灰', '藏青', '米', '卡其'] as const

/** 室内温度三档 → 实际温度（PRD §6.5.4） */
export const OFFICE_TEMP_MAP: Record<OfficeTemp, number> = {
  偏冷: 18,
  正常: 21,
  偏热: 25,
}

/** 通勤方式对室外体感温度的修正（PRD §6.2） */
export const COMMUTE_TEMP_OFFSET: Record<Commute, number> = {
  步行: -1,
  骑行: -3,
  公交地铁: 1,
  开车: 2,
}

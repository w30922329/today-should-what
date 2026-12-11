import { z } from 'zod'
import type { LlmToolSpec } from '../providers/llm.js'

export const DietTagSchema = z.enum(['辣', '牛羊肉', '海鲜', '内脏', '香菜', '素食', '清真'])

export const DishIntentSchema = z.object({
  form: z.enum(['汤水', '干爽']).optional(),
  staple: z.enum(['米饭', '面食']).optional(),
  heat: z.enum(['辣', '不辣']).optional(),
  meatRatio: z.enum(['肉多', '菜多']).optional(),
  maxMinutes: z.number().int().min(5).max(120).optional(),
  acquire: z.array(z.enum(['自己做', '外卖', '堂食'])).min(1).optional(),
})

export const OutfitIntentSchema = z.object({
  scene: z.enum(['通勤', '休闲', '运动户外']).optional(),
  formalityBump: z.number().int().min(-1).max(1).optional(),
  city: z.string().max(32).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/**
 * 工具参数 schema。**所有 agent 输出都必须先过这里**（PRD §7.3 红线 2）。
 * 参数非法只丢弃该次调用，不中断会话（docs/03-agent-design.md §4）。
 */
export const TOOL_SCHEMAS = {
  get_weather: z.object({ city: z.string().min(1).max(32), date: DateStr }),
  query_dishes: z.object({
    intent: DishIntentSchema.default({}),
    dietTags: z.array(DietTagSchema).default([]),
  }),
  compose_outfits: z.object({
    scene: z.enum(['通勤', '休闲', '运动户外']).default('通勤'),
    tOut: z.number().min(-50).max(55),
    tIn: z.number().min(10).max(35),
    commute: z.enum(['步行', '骑行', '公交地铁', '开车']).default('步行'),
    cold: z.enum(['怕冷', '正常', '怕热']).default('正常'),
  }),
  recall_memory: z.object({}),
} as const

export type ToolName = keyof typeof TOOL_SCHEMAS
export const TOOL_NAMES = Object.keys(TOOL_SCHEMAS) as ToolName[]

/**
 * 给大模型看的工具描述。JSON Schema 手写而不是从 zod 转：
 * 1) 避免依赖 zod 的 toJSONSchema（pnpm 下可能解析到 v3，没有这个 API）
 * 2) 模型需要的 schema 越简越好，校验用的严格 schema 不必暴露给模型
 * 校验仍然只走 TOOL_SCHEMAS。
 */
export const TOOL_SPECS: LlmToolSpec[] = [
  {
    name: 'get_weather',
    description:
      '查指定城市某一天的天气，返回体感温度、最高最低温、降水和气象预警。不知道穿多少时必须先调它。',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市名，例如 北京' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
      },
      required: ['city', 'date'],
    },
  },
  {
    name: 'query_dishes',
    description:
      '按口味与忌口筛选菜品，返回菜品簇和候选菜。用户说想吃什么时用这个，不要自己编菜名。',
    parameters: {
      type: 'object',
      properties: {
        intent: {
          type: 'object',
          description: '从用户话里抽出的约束，没提到就不要填',
          properties: {
            form: { type: 'string', enum: ['汤水', '干爽'] },
            staple: { type: 'string', enum: ['米饭', '面食'] },
            heat: { type: 'string', enum: ['辣', '不辣'] },
            meatRatio: { type: 'string', enum: ['肉多', '菜多'] },
            maxMinutes: { type: 'number', description: '最长可接受时间，分钟' },
          },
        },
        dietTags: {
          type: 'array',
          description: '忌口。素食/清真 是必须满足，其余是必须排除。留空表示用用户画像里的设置',
          items: {
            type: 'string',
            enum: ['辣', '牛羊肉', '海鲜', '内脏', '香菜', '素食', '清真'],
          },
        },
      },
    },
  },
  {
    name: 'compose_outfits',
    description:
      '按场景、室外体感温度和室内温度组合出 2-3 套搭配。返回的每一套都已通过全部硬约束，不要自己编造搭配。',
    parameters: {
      type: 'object',
      properties: {
        scene: { type: 'string', enum: ['通勤', '休闲', '运动户外'] },
        tOut: { type: 'number', description: '室外体感温度，来自 get_weather' },
        tIn: { type: 'number', description: '室内温度，来自用户画像' },
        commute: { type: 'string', enum: ['步行', '骑行', '公交地铁', '开车'] },
        cold: { type: 'string', enum: ['怕冷', '正常', '怕热'] },
      },
      required: ['tOut', 'tIn'],
    },
  },
  {
    name: 'recall_memory',
    description: '读取用户最近的偏好摘要。',
    parameters: { type: 'object', properties: {} },
  },
]

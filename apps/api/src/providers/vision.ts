import type { Thickness } from '@app/shared'
import { ApiError } from '../errors.js'

export interface DetectedItem {
  layer: '内搭' | '外层'
  category: '上装' | '下装' | '鞋' | '外套'
  subCategory: string | null
  thickness: Thickness
  confidence: number
}

export interface OutfitDetection {
  items: DetectedItem[]
  confidence: number
}

export interface VisionProvider {
  detectOutfit(image: Buffer): Promise<OutfitDetection>
}

const TIMEOUT_MS = 10000

const PROMPT = `识别这张照片里这个人身上穿的衣物，只输出 JSON，不要解释。
格式：{"items":[{"layer":"内搭或外层","category":"上装|下装|鞋|外套","subCategory":"具体品类或null","thickness":"薄|中|厚","confidence":0到1}],"confidence":0到1}
规则：
- layer 为「外层」的只有外套类（羽绒服、大衣、风衣、夹克）；毛衣、卫衣、衬衫、西装外套都算「内搭」。
- 不要识别人脸、身材、性别、年龄、肤色。
- 看不清的衣物把 subCategory 设为 null，并降低 confidence。`

/**
 * 通义千问 VL（DashScope OpenAI 兼容模式）。
 * 只取衣物类别与厚薄，照片不落盘（架构 ADR-4）。
 */
export function createQwenVision(opts: {
  apiKey: string
  baseUrl?: string
  model?: string
}): VisionProvider {
  const base = (opts.baseUrl ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(
    /\/+$/u,
    '',
  )
  const model = opts.model ?? 'qwen-vl-plus'

  return {
    async detectOutfit(image) {
      const b64 = image.toString('base64')
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), TIMEOUT_MS)

      let res: Response
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${opts.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: PROMPT },
                  { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
                ],
              },
            ],
            temperature: 0.1,
          }),
          signal: ac.signal,
        })
      } catch {
        throw new ApiError(
          ac.signal.aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_FAILED',
          ac.signal.aborted ? '识别超时' : '识别请求失败',
        )
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        throw new ApiError('UPSTREAM_FAILED', `识别服务返回 ${res.status}`)
      }

      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
      const text = json.choices?.[0]?.message?.content ?? ''
      const parsed = extractJson(text)
      if (!parsed) throw new ApiError('UPSTREAM_FAILED', '识别结果不是合法 JSON')

      return normalizeDetection(parsed)
    },
  }
}

/** 模型有时会把 JSON 包在 ```json 里，或前后带解释 */
function extractJson(text: string): unknown | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(text)?.[1]
  const raw = fenced ?? text
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
}

const CATEGORIES = new Set(['上装', '下装', '鞋', '外套'])
const THICKNESS = new Set(['薄', '中', '厚'])

/** 模型输出不可信：逐字段兜底，缺的丢掉而不是塞默认值 */
function normalizeDetection(raw: unknown): OutfitDetection {
  const obj = raw as { items?: unknown; confidence?: unknown }
  const items: DetectedItem[] = []

  if (Array.isArray(obj?.items)) {
    for (const it of obj.items) {
      const o = it as Record<string, unknown>
      const category = String(o.category ?? '')
      if (!CATEGORIES.has(category)) continue
      const thickness = THICKNESS.has(String(o.thickness)) ? (String(o.thickness) as Thickness) : '中'
      items.push({
        layer: o.layer === '外层' ? '外层' : '内搭',
        category: category as DetectedItem['category'],
        subCategory: typeof o.subCategory === 'string' && o.subCategory ? o.subCategory : null,
        thickness,
        confidence: clamp01(Number(o.confidence)),
      })
    }
  }

  const conf = Number(obj?.confidence)
  return {
    items,
    confidence: Number.isFinite(conf) ? clamp01(conf) : items.length > 0 ? 0.6 : 0,
  }
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.min(1, Math.max(0, n))
}

/** Mock：给一套固定的冬装，便于在没有 key 的情况下跑通体检链路 */
export function createMockVision(): VisionProvider {
  return {
    async detectOutfit(image) {
      if (image.length === 0) throw new ApiError('IMAGE_INVALID', '图片为空')
      return {
        confidence: 0.82,
        items: [
          { layer: '外层', category: '外套', subCategory: '羽绒服', thickness: '厚', confidence: 0.9 },
          { layer: '内搭', category: '上装', subCategory: '长袖T', thickness: '薄', confidence: 0.8 },
          { layer: '内搭', category: '下装', subCategory: '牛仔裤', thickness: '中', confidence: 0.75 },
          { layer: '内搭', category: '鞋', subCategory: '运动鞋', thickness: '中', confidence: 0.7 },
        ],
      }
    },
  }
}

export interface LlmToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export interface LlmResponse {
  content?: string
  toolCalls?: LlmToolCall[]
  tokens?: { in: number; out: number }
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** role='tool' 时必须带，指回是哪次调用 */
  toolCallId?: string
  /** role='assistant' 且这一轮要调工具时带上 */
  toolCalls?: LlmToolCall[]
}

export interface LlmToolSpec {
  name: string
  description: string
  /** JSON Schema */
  parameters: unknown
}

export interface LlmProvider {
  chat(messages: LlmMessage[], tools: LlmToolSpec[], timeoutMs: number): Promise<LlmResponse>
}

export class LlmError extends Error {
  constructor(
    readonly kind: 'timeout' | 'http' | 'parse',
    message: string,
  ) {
    super(message)
    this.name = 'LlmError'
  }
}

/**
 * 通用 OpenAI 兼容实现。DeepSeek / 通义千问 / 豆包 / 智谱 等都提供
 * /chat/completions + tools 调用，换一家只改 baseUrl 与 model。
 */
export function createOpenAiCompatLlm(opts: {
  apiKey: string
  baseUrl: string
  model: string
}): LlmProvider {
  const url = `${opts.baseUrl.replace(/\/+$/u, '')}/chat/completions`

  return {
    async chat(messages, tools, timeoutMs) {
      const body = {
        model: opts.model,
        messages: messages.map(toWireMessage),
        tools: tools.map((t) => ({
          type: 'function' as const,
          function: { name: t.name, description: t.description, parameters: t.parameters },
        })),
        tool_choice: 'auto',
        temperature: 0.2,
      }

      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), timeoutMs)

      let res: Response
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${opts.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: ac.signal,
        })
      } catch (e) {
        throw new LlmError(
          ac.signal.aborted ? 'timeout' : 'http',
          ac.signal.aborted ? '模型响应超时' : `模型请求失败：${String(e)}`,
        )
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '')
        // 把上游原始响应打到日志：429 可能是限流也可能是额度，只有 code 分得清
        console.error('[llm] 上游返回', res.status, text.slice(0, 300))
        throw new LlmError('http', describeUpstreamError(res.status, text))
      }

      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null
            tool_calls?: Array<{
              id: string
              function?: { name?: string; arguments?: string }
            }>
          }
        }>
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }

      const msg = json.choices?.[0]?.message
      if (!msg) throw new LlmError('parse', '模型返回里没有 choices[0].message')

      const toolCalls: LlmToolCall[] = []
      for (const call of msg.tool_calls ?? []) {
        const name = call.function?.name
        if (!name) continue
        let args: Record<string, unknown> = {}
        try {
          args = call.function?.arguments ? JSON.parse(call.function.arguments) : {}
        } catch {
          // 参数不是合法 JSON：交给 agent 循环的 schema 校验去拒绝
          args = { __raw: call.function?.arguments ?? '' }
        }
        toolCalls.push({ id: call.id ?? `call_${toolCalls.length}`, name, args })
      }

      return {
        ...(msg.content ? { content: msg.content } : {}),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(json.usage
          ? {
              tokens: {
                in: json.usage.prompt_tokens ?? 0,
                out: json.usage.completion_tokens ?? 0,
              },
            }
          : {}),
      }
    },
  }
}

/**
 * 把上游的英文报错翻成能直接给用户看的一句话。
 * 演示时最怕抛一个 "Free quota exhausted" 出来没人看得懂。
 */
export function describeUpstreamError(status: number, body: string): string {
  if (status === 401 || /invalid_api_key|Incorrect API key/iu.test(body)) {
    return '模型 key 无效或已失效'
  }
  if (/FreeTierOnly|Free quota exhausted/iu.test(body)) {
    return '模型免费额度已用尽：请在百炼控制台关闭「仅使用免费额度」或充值后重试'
  }
  if (status === 429) return '模型调用过于频繁或额度不足，稍后再试'
  if (status === 403) return '模型调用被拒绝（账号权限或余额问题）'
  if (status >= 500) return '模型服务暂时不可用'
  return `模型返回 ${status}：${body.slice(0, 120)}`
}

function toWireMessage(m: LlmMessage): Record<string, unknown> {  if (m.role === 'tool') {
    return { role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.content }
  }
  if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
    return {
      role: 'assistant',
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      })),
    }
  }
  return { role: m.role, content: m.content }
}

/**
 * 开发期 mock：用最朴素的规则模拟一次「感知 → 调工具 → 回话」，
 * 让 agent 循环在没有 key 时也能跑通并被测试覆盖。
 */
export function createMockLlm(): LlmProvider {
  let turn = 0
  return {
    async chat(messages) {
      turn += 1
      const system = messages.find((m) => m.role === 'system')?.content ?? ''
      const text = messages.find((m) => m.role === 'user')?.content ?? ''
      const toolMsgs = messages.filter((m) => m.role === 'tool')
      const lastAssistant = messages.filter((m) => m.role === 'assistant').at(-1)
      const lastToolName = lastAssistant?.toolCalls?.[0]?.name ?? ''

      // 从 system prompt 里读出画像，别写死城市
      const city = /城市：(.+)/u.exec(system)?.[1]?.trim() ?? '上海'
      const tIn = Number(/办公室温度：([\d.]+)/u.exec(system)?.[1] ?? 21)

      if (toolMsgs.length === 0) {
        if (text.includes('吃')) {
          const intent: Record<string, unknown> = {}
          if (text.includes('汤')) intent.form = '汤水'
          if (text.includes('不辣')) intent.heat = '不辣'
          else if (text.includes('辣')) intent.heat = '辣'
          const m = text.match(/(\d+)\s*分钟/u)
          if (m?.[1]) intent.maxMinutes = Number(m[1])
          return {
            toolCalls: [{ id: `c${turn}`, name: 'query_dishes', args: { intent, dietTags: [] } }],
            tokens: { in: 120, out: 30 },
          }
        }
        return {
          toolCalls: [
            {
              id: `c${turn}`,
              name: 'get_weather',
              args: { city, date: new Date().toISOString().slice(0, 10) },
            },
          ],
          tokens: { in: 110, out: 25 },
        }
      }

      // 第二轮：拿到天气后再排搭配
      if (lastToolName === 'get_weather') {
        const payload = safeParse(toolMsgs.at(-1)?.content ?? '{}')
        const tOut = typeof payload?.feelsLike === 'number' ? payload.feelsLike : 8
        return {
          toolCalls: [
            {
              id: `c${turn}`,
              name: 'compose_outfits',
              args: { scene: '通勤', tOut, tIn, commute: '公交地铁', cold: '正常' },
            },
          ],
          tokens: { in: 180, out: 40 },
        }
      }

      return { content: '已经按你的条件筛过一轮，下面是最接近的选项。', tokens: { in: 200, out: 20 } }
    },
  }
}

function safeParse(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

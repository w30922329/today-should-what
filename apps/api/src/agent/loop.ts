import type { AgentCard, AgentReply, AgentTrace, TraceTurn } from '@app/shared'
import type { LlmMessage, LlmProvider } from '../providers/llm.js'
import { LlmError } from '../providers/llm.js'
import { TOOL_SCHEMAS, TOOL_SPECS } from './schema.js'
import { runTool, type ToolContext } from './tools.js'

export const MAX_LLM_CALLS = 3
export const MAX_TOOL_CALLS = 8
const LLM_TIMEOUT_MS = 8000

export interface AgentRequest {
  sessionId: string
  text: string
  now: number
  seed: string
  /** 画像要点，写进 system prompt：真实模型靠它知道查哪个城市 */
  context: {
    city: string | null
    indoorTemp: number
    commute: string
  }
}

/**
 * O2 守卫：答复里出现的菜品 / 模板 id，必须出现在某次工具返回中。
 * 把「agent 不许编造」从口号变成可运行断言（docs/03-agent-design.md §5.3）。
 */
export function assertNoFabricatedIds(text: string, allowed: Set<string>): boolean {
  const dishIds = text.match(/\bd\d{3}\b/g) ?? []
  const outfitIds = text.match(/T[1-8]-[^\s-]+-\d{2}/g) ?? []
  const used = [...dishIds, ...outfitIds]
  if (used.length === 0) return true
  return used.every((id) => allowed.has(id))
}

const SYSTEM_PROMPT = `你是「今天吃什么 / 今天穿什么」的助手。
规则：
1. 只能通过工具获取事实，不得自己编造菜品或搭配的名称、编号。
2. 不知道天气时，先调 get_weather，再调 compose_outfits。
3. 用户想吃东西时调 query_dishes，把他的话转成 form/staple/heat/maxMinutes。
4. 提到某件衣物或某道菜时，必须用工具返回里的原名，不要改写（例如「薄针织」不能说成「厚针织衫」）。
5. 得到工具结果后用中文简短回答，最多两句，不要罗列全部候选。`

function buildSystemPrompt(ctx: AgentRequest['context']): string {
  return [
    SYSTEM_PROMPT,
    '',
    '用户当前情况：',
    `城市：${ctx.city ?? '未设置'}`,
    `办公室温度：${ctx.indoorTemp}°C`,
    `通勤方式：${ctx.commute}`,
    `今天日期：${new Date().toISOString().slice(0, 10)}`,
  ].join('\n')
}

export async function runAgent(
  req: AgentRequest,
  llm: LlmProvider,
  toolCtx: ToolContext,
): Promise<{ reply: AgentReply; trace: AgentTrace }> {
  const trace: AgentTrace = {
    sessionId: req.sessionId,
    startedAt: new Date(req.now).toISOString(),
    turns: [],
    outcome: 'ok',
  }

  const messages: LlmMessage[] = [
    { role: 'system', content: buildSystemPrompt(req.context) },
    { role: 'user', content: req.text },
  ]

  const allowedIds = new Set<string>()
  const usedTools: Array<{ name: string; resultIds: string[] }> = []
  const cards: AgentCard[] = []

  let llmCalls = 0
  let toolCalls = 0

  const finish = (reply: Omit<AgentReply, 'trace' | 'cards'>, withCards = cards): AgentReply => ({
    ...reply,
    cards: withCards,
    trace,
  })

  while (llmCalls < MAX_LLM_CALLS) {
    llmCalls += 1
    const t0 = Date.now()
    let res
    try {
      res = await llm.chat(messages, TOOL_SPECS, LLM_TIMEOUT_MS)
    } catch (e) {
      trace.outcome = 'fallback'
      const reason = e instanceof LlmError ? e.kind : 'error'
      trace.turns.push({ kind: 'llm', latencyMs: Date.now() - t0, rejected: `${reason}: ${String(e)}` })
      // 打到服务端日志：Railway / Docker 的日志里能直接看到上游为什么失败
      console.error('[agent] LLM 调用失败:', e instanceof Error ? e.message : e)
      return {
        reply: finish(
          {
            kind: 'degraded',
            usedTools,
            reason: `llm-${reason}`,
            message: e instanceof LlmError ? e.message : '模型调用失败',
          },
          [],
        ),
        trace,
      }
    }
    trace.turns.push({
      kind: 'llm',
      latencyMs: Date.now() - t0,
      ...(res.tokens ? { tokens: res.tokens } : {}),
    })

    if (!res.toolCalls || res.toolCalls.length === 0) {
      const text = res.content ?? ''
      if (!assertNoFabricatedIds(text, allowedIds)) {
        trace.outcome = 'degraded'
        return {
          reply: finish({ kind: 'degraded', usedTools, reason: 'fabricated-ids' }, []),
          trace,
        }
      }
      return { reply: finish({ kind: 'text', text, usedTools }), trace }
    }

    // 先把这一轮的工具调用整体记进对话，再逐条回灌结果
    messages.push({ role: 'assistant', content: res.content ?? '', toolCalls: res.toolCalls })

    for (const call of res.toolCalls) {
      const schema = TOOL_SCHEMAS[call.name as keyof typeof TOOL_SCHEMAS]

      if (!schema) {
        trace.turns.push({ kind: 'tool', name: call.name, latencyMs: 0, rejected: 'UNKNOWN_TOOL' })
        messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: JSON.stringify({ error: 'UNKNOWN_TOOL', name: call.name }),
        })
        continue
      }

      const parsed = schema.safeParse(call.args)
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
        // 只丢这一次调用，不中断会话；把错误回灌给模型，让它自己改
        trace.turns.push({ kind: 'tool', name: call.name, args: call.args, latencyMs: 0, rejected: issues })
        messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: JSON.stringify({ error: 'INVALID_ARGS', issues }),
        })
        continue
      }

      if (toolCalls >= MAX_TOOL_CALLS) {
        messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: JSON.stringify({ error: 'TOOL_BUDGET_EXCEEDED' }),
        })
        continue
      }

      toolCalls += 1
      const t1 = Date.now()
      let result
      try {
        result = await runTool(call.name, parsed.data as Record<string, unknown>, toolCtx)
      } catch (e) {
        // 工具抛错（上游挂了、能力未配置）不能把整个会话带崩，
        // 把错误回灌给模型，让它换条路或直接回话
        const msg = e instanceof Error ? e.message : String(e)
        trace.turns.push({
          kind: 'tool',
          name: call.name,
          args: parsed.data,
          latencyMs: Date.now() - t1,
          rejected: msg,
        })
        messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: JSON.stringify({ error: 'TOOL_FAILED', message: msg }),
        })
        continue
      }
      for (const id of result.ids) allowedIds.add(id)
      usedTools.push({ name: call.name, resultIds: result.ids })
      if (result.cards.length > 0 && cards.length === 0) cards.push(...result.cards)

      const turn: TraceTurn = {
        kind: 'tool',
        name: call.name,
        args: parsed.data,
        latencyMs: Date.now() - t1,
        resultSummary: result.summary,
      }
      trace.turns.push(turn)

      messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(result.payload) })
    }
  }

  trace.outcome = 'degraded'
  return { reply: finish({ kind: 'degraded', usedTools, reason: 'max-llm-calls' }), trace }
}

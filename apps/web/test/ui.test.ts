// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import App from '../src/App.vue'
import { state, DEFAULT_PROFILE } from '../src/store'

/**
 * 前端冒烟测试：真实挂载、真实交互。
 * 抓的是「编译能过但运行时炸」的问题，不是样式。
 */

function reset(): void {
  state.view = 'home'
  state.uid = 'test-uid'
  state.profile = { ...DEFAULT_PROFILE, dietTags: [] }
  state.online = true
  state.booted = true
  state.sessionReady = true
  state.debug = false
  state.caps = { agent: true, weather: true, vision: true, mock: false, known: true }
}

beforeEach(() => {
  reset()
  state.query = ''
  state.agentResult = null
  state.agentLoading = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).includes('/api/weather')) {
        return new Response(
          JSON.stringify({
            city: '北京',
            date: '2026-11-29',
            temp: 8,
            feelsLike: 6,
            tempMax: 11,
            tempMin: 3,
            humidity: 55,
            windScale: '3-4',
            precipProb: 10,
            text: '多云',
            alerts: [],
            fetchedAt: '2026-11-29T00:00:00Z',
          }),
          { status: 200 },
        )
      }
      if (String(url).includes('/api/agent')) {
        return new Response(
          JSON.stringify({
            kind: 'text',
            text: '已经按你的条件筛过一轮。',
            usedTools: [{ name: 'query_dishes', resultIds: ['d005'] }],
            cards: [
              { kind: 'dish', id: 'd005', title: '酸汤蔬菜煲', subtitle: '汤水 · 米饭', tags: ['素食'] },
            ],
            trace: {
              sessionId: 's1',
              startedAt: '2026-11-29T00:00:00Z',
              outcome: 'ok',
              turns: [
                { kind: 'llm', latencyMs: 900, tokens: { in: 120, out: 30 } },
                {
                  kind: 'tool',
                  name: 'query_dishes',
                  args: { intent: { form: '汤水' } },
                  latencyMs: 5,
                  resultSummary: '16 个菜品簇，48 道候选',
                },
              ],
            },
          }),
          { status: 200 },
        )
      }
      return new Response('{}', { status: 200 })
    }),
  )
})

const testid = (id: string) => `[data-testid="${id}"]`

describe('首页', () => {
  it('渲染两个入口', () => {
    const w = mount(App)
    expect(w.text()).toContain('今天吃什么')
    expect(w.text()).toContain('今天穿什么')
  })

  it('点卡片进入吃什么', async () => {
    const w = mount(App)
    await w.find(testid('card-dish')).trigger('click')
    expect(state.view).toBe('dish')
  })

  it('点卡片进入穿什么', async () => {
    const w = mount(App)
    await w.find(testid('card-outfit')).trigger('click')
    expect(state.view).toBe('outfit')
  })
})

describe('吃什么流程', () => {
  it('一路点到底并出结果', async () => {
    state.view = 'dish'
    const w = mount(App)

    for (let i = 0; i < 4; i += 1) {
      const options = w.findAll(testid('option'))
      if (options.length === 0) break
      await options[0]!.trigger('click')
    }

    expect(w.find(testid('result-main')).exists()).toBe(true)
    expect(w.text()).toContain('主推')
    expect(w.find(testid('result-alt')).exists()).toBe(true)
  })

  it('「换一个」后主推换掉', async () => {
    state.view = 'dish'
    const w = mount(App)
    for (let i = 0; i < 4; i += 1) {
      const options = w.findAll(testid('option'))
      if (options.length === 0) break
      await options[0]!.trigger('click')
    }
    const before = w.find(testid('result-main')).text()
    await w.find(testid('another')).trigger('click')
    const after = w.find(testid('result-main')).text()
    expect(after).not.toBe(before)
  })

  it('忌口把树剪空时有兜底', () => {
    state.profile = {
      ...DEFAULT_PROFILE,
      dietTags: ['清真', '素食', '辣', '牛羊肉', '海鲜', '内脏', '香菜'],
    }
    state.view = 'dish'
    const w = mount(App)
    expect(w.text()).toContain('没有可选的了')
  })

  it('返回按钮回首页', async () => {
    state.view = 'dish'
    const w = mount(App)
    await w.find(testid('back')).trigger('click')
    expect(state.view).toBe('home')
  })
})

describe('设置页：草稿 + 确认 / 取消', () => {
  it('不改动时保存按钮禁用', () => {
    state.view = 'settings'
    const w = mount(App)
    expect(w.find(testid('save')).attributes('disabled')).toBeDefined()
  })

  it('改了办公室冷热 → 变成可保存，且室内温度跟着映射', async () => {
    state.view = 'settings'
    const w = mount(App)
    const opts = w.findAll(testid('office-option'))
    await opts[2]!.trigger('click') // 偏热
    expect(w.find(testid('save')).attributes('disabled')).toBeUndefined()
    expect(w.text()).toContain('按 25°C 计算内搭')
  })

  it('点保存才落库', async () => {
    state.view = 'settings'
    const w = mount(App)
    const opts = w.findAll(testid('office-option'))
    await opts[2]!.trigger('click')
    await w.find(testid('save')).trigger('click')
    await flushPromises()

    expect(state.profile.officeTemp).toBe('偏热')
    expect(state.profile.indoorTemp).toBe(25)
    expect(state.view).toBe('home')
  })

  it('点取消不落库', async () => {
    state.view = 'settings'
    const w = mount(App)
    const opts = w.findAll(testid('office-option'))
    await opts[2]!.trigger('click')
    await w.find(testid('cancel')).trigger('click')
    await flushPromises()

    expect(state.profile.officeTemp).toBe('正常')
    expect(state.profile.indoorTemp).toBe(21)
    expect(state.view).toBe('home')
  })

  it('忌口勾选也走草稿', async () => {
    state.view = 'settings'
    const w = mount(App)
    const diets = w.findAll(testid('diet-option'))
    await diets[0]!.trigger('click') // 素食
    expect(w.find(testid('save')).attributes('disabled')).toBeUndefined()
    expect(state.profile.dietTags).toEqual([]) // 还没保存

    await w.find(testid('save')).trigger('click')
    await flushPromises()
    expect(state.profile.dietTags).toContain('素食')
  })
})

describe('一句话入口（agent）', () => {
  it('首页有输入框和示例', () => {
    const w = mount(App)
    expect(w.find(testid('ask-input')).exists()).toBe(true)
    expect(w.findAll(testid('ask-example')).length).toBeGreaterThan(0)
  })

  it('点示例直接进入 agent 页并展示答案与卡片', async () => {
    const w = mount(App)
    await w.findAll(testid('ask-example'))[0]!.trigger('click')
    expect(state.view).toBe('agent')

    await flushPromises()
    expect(w.find(testid('agent-text')).exists()).toBe(true)
    expect(w.findAll(testid('agent-card')).length).toBeGreaterThan(0)
  })

  it('默认不展示 trace（普通用户不该看到工具调用）', async () => {
    state.view = 'agent'
    state.query = '想吃点热的'
    const w = mount(App)
    await flushPromises()
    expect(w.find(testid('agent-trace')).exists()).toBe(false)
    expect(w.text()).not.toContain('query_dishes')
  })

  it('?debug=1 时才展示 trace', async () => {
    state.debug = true
    state.view = 'agent'
    state.query = '想吃点热的'
    const w = mount(App)
    await flushPromises()
    expect(w.find(testid('agent-trace')).exists()).toBe(true)
    expect(w.text()).toContain('query_dishes')
    expect(w.text()).toContain('ms')
  })

  it('输入框为空时发送按钮禁用', () => {
    const w = mount(App)
    expect(w.find(testid('ask-send')).attributes('disabled')).toBeDefined()
  })

  it('agent 降级时给出提示但仍可继续', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ kind: 'degraded', usedTools: [], cards: [], reason: 'max-llm-calls' }), {
            status: 200,
          }),
      ),
    )
    state.view = 'agent'
    state.query = '随便说点什么'
    const w = mount(App)
    await flushPromises()
    expect(w.find(testid('agent-degraded')).exists()).toBe(true)
  })
})

describe('能力开关（没 key 就不显示入口）', () => {
  it('后端没配大模型时，首页不出现输入框', () => {
    state.caps = { agent: false, weather: true, vision: true, mock: false, known: true }
    const w = mount(App)
    expect(w.find(testid('ask-card')).exists()).toBe(false)
    expect(w.text()).toContain('只能用上面的点图方式')
  })

  it('USE_MOCK 时首页明确标注是演示数据', () => {
    state.caps = { agent: true, weather: true, vision: true, mock: true, known: true }
    const w = mount(App)
    expect(w.text()).toContain('演示数据')
  })

  it('后端没配天气时，穿什么页改为手动输入温度', async () => {
    state.caps = { agent: true, weather: false, vision: true, mock: false, known: true }
    state.profile = { ...DEFAULT_PROFILE, city: '北京', dietTags: [] }
    state.view = 'outfit'
    const w = mount(App)
    await flushPromises()
    expect(w.find(testid('manual-temp')).exists()).toBe(true)
    expect(w.text()).toContain('还没配置天气服务')
    expect(w.text()).not.toContain('正在取')
  })
})

describe('穿什么页：进入即取天气', () => {
  it('有城市时自动取天气并直接出方案，不再有中间页', async () => {
    state.profile = { ...DEFAULT_PROFILE, city: '北京', dietTags: [] }
    state.view = 'outfit'
    const w = mount(App)
    await flushPromises()

    expect(w.find('[data-testid="outfit-main"]').exists()).toBe(true)
    expect(w.text()).not.toContain('取今天的天气') // 中间页已删掉
  })

  it('没设城市时提示去设置，并给手动温度兜底', async () => {
    state.profile = { ...DEFAULT_PROFILE, city: null, dietTags: [] }
    state.view = 'outfit'
    const w = mount(App)
    await flushPromises()

    expect(w.text()).toContain('还没设置城市')
    expect(w.find('[data-testid="outfit-main"]').exists()).toBe(false)
  })

  it('天气失败时降级，提示重试或手选温度', async () => {
    state.profile = { ...DEFAULT_PROFILE, city: '北京', dietTags: [] }
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    state.view = 'outfit'
    const w = mount(App)
    await flushPromises()

    expect(w.text()).toContain('重试')
    expect(w.text()).toContain('手选体感温度')
  })
})

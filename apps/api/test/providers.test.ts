import { describe, expect, it, vi, afterEach } from 'vitest'
import { createOpenAiCompatLlm, LlmError } from '../src/providers/llm.js'
import { createQWeather, createWttr } from '../src/providers/weather.js'
import { createQwenVision } from '../src/providers/vision.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// ---------- LLM ----------

describe('OpenAI 兼容 LLM', () => {
  it('把工具与消息按接口格式发出，并解析出 tool_calls', async () => {
    let captured: Record<string, unknown> | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = JSON.parse(String(init.body)) as Record<string, unknown>
        return json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    function: {
                      name: 'get_weather',
                      arguments: '{"city":"北京","date":"2026-11-29"}',
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        })
      }),
    )

    const llm = createOpenAiCompatLlm({
      apiKey: 'k',
      baseUrl: 'https://example.com/v1',
      model: 'test-model',
    })

    const res = await llm.chat([{ role: 'user', content: '今天穿什么' }], [
      { name: 'get_weather', description: '查天气', parameters: { type: 'object' } },
    ], 3000)

    expect(captured).not.toBeNull()
    expect(captured!.model).toBe('test-model')
    expect((captured!.tools as unknown[]).length).toBe(1)
    expect(res.toolCalls).toEqual([
      { id: 'call_1', name: 'get_weather', args: { city: '北京', date: '2026-11-29' } },
    ])
    expect(res.tokens).toEqual({ in: 100, out: 20 })
  })

  it('tool 消息与 assistant 的 tool_calls 按协议序列化', async () => {
    let captured: { messages?: Array<Record<string, unknown>> } | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = JSON.parse(String(init.body)) as { messages: Array<Record<string, unknown>> }
        return json({ choices: [{ message: { content: '好的' } }] })
      }),
    )

    const llm = createOpenAiCompatLlm({ apiKey: 'k', baseUrl: 'https://x/v1', model: 'm' })
    await llm.chat(
      [
        { role: 'user', content: '问' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_weather', args: { a: 1 } }] },
        { role: 'tool', content: '{"ok":true}', toolCallId: 'c1' },
      ],
      [],
      3000,
    )

    const msgs = captured!.messages!
    expect(msgs[1]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'c1' }] })
    expect(msgs[2]).toMatchObject({ role: 'tool', tool_call_id: 'c1' })
  })

  it('HTTP 非 2xx 抛 LlmError(http)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad', { status: 500 })))
    const llm = createOpenAiCompatLlm({ apiKey: 'k', baseUrl: 'https://x/v1', model: 'm' })
    await expect(llm.chat([], [], 3000)).rejects.toBeInstanceOf(LlmError)
  })

  it('上游报错翻成人话：额度用尽 / key 无效 / 限流', async () => {
    const cases: Array<[number, string, string]> = [
      [403, '{"code":"AllocationQuota.FreeTierOnly","message":"Free quota exhausted"}', '免费额度已用尽'],
      [401, '{"error":"Incorrect API key provided"}', 'key 无效'],
      [429, '{"code":"limit_requests"}', '过于频繁'],
    ]
    for (const [status, body, expectWord] of cases) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))
      const llm = createOpenAiCompatLlm({ apiKey: 'k', baseUrl: 'https://x/v1', model: 'm' })
      await expect(llm.chat([], [], 3000)).rejects.toThrowError(new RegExp(expectWord, 'u'))
    }
  })

  it('参数不是合法 JSON 时交给上层校验，不在这里炸', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          choices: [
            {
              message: {
                tool_calls: [{ id: 'c', function: { name: 'query_dishes', arguments: 'not json' } }],
              },
            },
          ],
        }),
      ),
    )
    const llm = createOpenAiCompatLlm({ apiKey: 'k', baseUrl: 'https://x/v1', model: 'm' })
    const res = await llm.chat([], [], 3000)
    expect(res.toolCalls?.[0]?.args.__raw).toBe('not json')
  })
})

// ---------- 天气 ----------

describe('和风天气', () => {
  it('依次查 geo / now / 3d / warning 并拼出快照', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        if (url.includes('city/lookup')) return json({ code: '200', location: [{ id: '101010100', name: '北京' }] })
        if (url.includes('weather/now'))
          return json({
            code: '200',
            now: { temp: '8', feelsLike: '6', text: '多云', humidity: '55', windScale: '3-4' },
          })
        if (url.includes('weather/3d'))
          return json({ code: '200', daily: [{ tempMax: '11', tempMin: '3', precip: '10' }] })
        return json({ code: '200', warning: [{ title: '大风预警', typeName: '大风', level: '蓝色' }] })
      }),
    )

    const w = createQWeather({ apiKey: 'key', host: 'https://api.test', geoHost: 'https://geo.test' })
    const snap = await w.fetch('北京市', '2026-11-29')

    expect(snap.city).toBe('北京')
    expect(snap.feelsLike).toBe(6)
    expect(snap.tempMax).toBe(11)
    expect(snap.tempMin).toBe(3)
    expect(snap.precipProb).toBe(10)
    expect(snap.alerts[0]?.title).toBe('大风预警')
    expect(urls.length).toBe(4)
  })

  it('缺体感温度时报错，触发上层降级（不是拿气温凑数）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('city/lookup')) return json({ code: '200', location: [{ id: '1', name: '北京' }] })
        if (url.includes('weather/now')) return json({ code: '200', now: { temp: '8', text: '晴' } })
        if (url.includes('weather/3d')) return json({ code: '200', daily: [] })
        return json({ code: '200', warning: [] })
      }),
    )
    const w = createQWeather({ apiKey: 'k' })
    await expect(w.fetch('北京', '2026-11-29')).rejects.toThrowError(/体感温度/u)
  })

  it('找不到城市时报错', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ code: '404', location: [] })))
    const w = createQWeather({ apiKey: 'k' })
    await expect(w.fetch('不存在的地方', '2026-11-29')).rejects.toThrowError(/找不到城市/u)
  })
})

// ---------- wttr.in（免 key） ----------

describe('wttr.in', () => {
  it('解析体感/最高最低/降水概率，英文描述转中文，风力换算成等级', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          current_condition: [
            {
              temp_C: '7',
              FeelsLikeC: '3',
              humidity: '32',
              weatherDesc: [{ value: 'Partly cloudy' }],
              windspeedKmph: '15',
            },
          ],
          weather: [
            { maxtempC: '7', mintempC: '1', hourly: [{ chanceofrain: '6' }, { chanceofrain: '40' }] },
          ],
          nearest_area: [{ areaName: [{ value: 'Beijing' }] }],
        }),
      ),
    )

    const s = await createWttr().fetch('北京', '2026-11-29')
    expect(s.feelsLike).toBe(3)
    expect(s.tempMax).toBe(7)
    expect(s.tempMin).toBe(1)
    expect(s.precipProb).toBe(40)
    expect(s.text).toBe('多云')
    expect(s.windScale).toBe('3')
    // 这个源没有气象预警，是已知降级 —— 断言为空，免得以后误以为有
    expect(s.alerts).toEqual([])
  })

  it('拿不到 current_condition 时报错而不是编数据', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({})))
    await expect(createWttr().fetch('北京', '2026-11-29')).rejects.toThrowError(/查不到/u)
  })

  it('上游 5xx 时报错', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })))
    await expect(createWttr().fetch('北京', '2026-11-29')).rejects.toThrowError(/503/u)
  })
})

// ---------- 视觉 ----------
describe('通义千问 VL 体检', () => {
  it('从 ```json 代码块里解析出结构并归一化', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          choices: [
            {
              message: {
                content:
                  '```json\n{"items":[{"layer":"外层","category":"外套","subCategory":"羽绒服","thickness":"厚","confidence":0.9},{"layer":"内搭","category":"上装","thickness":"薄","confidence":1.4}],"confidence":0.8}\n```',
              },
            },
          ],
        }),
      ),
    )

    const v = createQwenVision({ apiKey: 'k' })
    const d = await v.detectOutfit(Buffer.from('fake-image'))

    expect(d.confidence).toBe(0.8)
    expect(d.items.length).toBe(2)
    expect(d.items[0]).toMatchObject({ layer: '外层', category: '外套', thickness: '厚' })
    // confidence 被钳到 [0,1]
    expect(d.items[1]?.confidence).toBe(1)
  })

  it('丢掉不合法的类别，不塞默认值', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          choices: [
            { message: { content: '{"items":[{"category":"帽子","thickness":"厚"},{"category":"鞋","thickness":"中"}]}' } },
          ],
        }),
      ),
    )
    const v = createQwenVision({ apiKey: 'k' })
    const d = await v.detectOutfit(Buffer.from('x'))
    expect(d.items.length).toBe(1)
    expect(d.items[0]?.category).toBe('鞋')
  })

  it('返回不是 JSON 时报错，触发降级', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ choices: [{ message: { content: '我看不清这张照片' } }] })),
    )
    const v = createQwenVision({ apiKey: 'k' })
    await expect(v.detectOutfit(Buffer.from('x'))).rejects.toThrowError(/不是合法 JSON/u)
  })
})

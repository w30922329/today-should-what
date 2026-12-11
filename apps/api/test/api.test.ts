import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import { createMockWeather } from '../src/providers/weather.js'
import { loadConfig } from '../src/config.js'

const UID = 'u-1'
// 测试里显式开 mock：默认配置下没 key 就不再返回假数据了
const cfg = {
  ...loadConfig({}),
  agentEnabled: true,
  rateLimitPerMin: 1000,
  useMock: true,
}

function setup(overrides: Parameters<typeof buildApp>[0] = {}) {
  const app = buildApp({ config: cfg, now: () => Date.UTC(2026, 10, 29, 8), ...overrides })
  return app
}

let app: ReturnType<typeof setup>

beforeEach(async () => {
  app = setup()
  await app.inject({ method: 'POST', url: '/api/session', payload: { userId: UID } })
})

describe('POST /api/session', () => {
  it('创建用户，返回同一个 userId', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/session', payload: { userId: 'u-2' } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ userId: 'u-2' })
  })

  it('幂等：重复调用不报错', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/session', payload: { userId: UID } })
    expect(res.statusCode).toBe(200)
  })

  it('参数不合法 → 400 BAD_REQUEST', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/session', payload: {} })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('BAD_REQUEST')
  })
})

describe('GET /api/profile', () => {
  it('缺 X-User-Id → 401 UNKNOWN_USER', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/profile' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('UNKNOWN_USER')
  })

  it('首次读取返回默认画像', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/profile', headers: { 'x-user-id': UID } })
    expect(res.statusCode).toBe(200)
    const p = res.json()
    expect(p.indoorTemp).toBe(21)
    expect(p.commute).toBe('步行')
    expect(p.dietTags).toEqual([])
  })
})

describe('PUT /api/profile', () => {
  it('只传 officeTemp 时同步 indoorTemp', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers: { 'x-user-id': UID },
      payload: { officeTemp: '偏热' },
    })
    const res = await app.inject({ method: 'GET', url: '/api/profile', headers: { 'x-user-id': UID } })
    expect(res.json().officeTemp).toBe('偏热')
    expect(res.json().indoorTemp).toBe(25)
  })

  it('两个都传时以 indoorTemp 为准', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers: { 'x-user-id': UID },
      payload: { officeTemp: '偏热', indoorTemp: 23 },
    })
    const res = await app.inject({ method: 'GET', url: '/api/profile', headers: { 'x-user-id': UID } })
    expect(res.json().indoorTemp).toBe(23)
    expect(res.json().officeTemp).toBe('偏热')
  })

  it('indoorTemp 越界 → 400', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/profile',
      headers: { 'x-user-id': UID },
      payload: { indoorTemp: 40 },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('GET /api/weather', () => {
  it('返回快照并写入缓存（第二次不再打上游）', async () => {
    let calls = 0
    const counting = {
      async fetch(city: string, date: string) {
        calls += 1
        return createMockWeather().fetch(city, date)
      },
    }
    const a = buildApp({ config: cfg, weather: counting })
    await a.inject({ method: 'POST', url: '/api/session', payload: { userId: UID } })

    const url = '/api/weather?city=上海市&date=2026-11-29'
    const r1 = await a.inject({ method: 'GET', url, headers: { 'x-user-id': UID } })
    const r2 = await a.inject({ method: 'GET', url, headers: { 'x-user-id': UID } })

    expect(r1.statusCode).toBe(200)
    expect(r1.json().city).toBe('上海')
    expect(calls).toBe(1)
    expect(r2.json()).toEqual(r1.json())
  })

  it('缺 date → 400', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/weather?city=上海',
      headers: { 'x-user-id': UID },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /api/check', () => {
  it('返回双层结论，且不落盘', async () => {
    const boundary = '----t'
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      Buffer.from('fake-jpeg-bytes'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])

    const res = await app.inject({
      method: 'POST',
      url: '/api/check',
      headers: {
        'x-user-id': UID,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.innerWarmth).toBeGreaterThan(0)
    expect(body.outerWarmth).toBeGreaterThan(0)
    expect(['冬季', '单层', '夏季']).toContain(body.mode)
    expect(body.indoor.verdict).toBeDefined()
    expect(body.outdoor.verdict).toBeDefined()
  })
})

describe('POST /api/agent', () => {
  it('未启用 agent → 200 + degraded（不是 5xx）', async () => {
    const a = buildApp({ config: { ...cfg, agentEnabled: false } })
    await a.inject({ method: 'POST', url: '/api/session', payload: { userId: UID } })
    const res = await a.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': UID },
      payload: { text: '今天吃什么' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().kind).toBe('degraded')
    expect(res.json().reason).toBe('disabled')
  })

  it('mock LLM 能走完一轮工具调用并返回文本', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': UID },
      payload: { text: '想吃点热的不辣的' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.kind).toBe('text')
    expect(body.usedTools.length).toBeGreaterThan(0)
    expect(body.usedTools[0].name).toBe('query_dishes')
    expect(body.usedTools[0].resultIds.length).toBeGreaterThan(0)
  })

  it('返回 trace 与给 UI 用的卡片', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': UID },
      payload: { text: '想吃点热的不辣的' },
    })
    const body = res.json()
    expect(Array.isArray(body.trace.turns)).toBe(true)
    expect(body.trace.outcome).toBe('ok')
    expect(body.trace.turns.some((t: { kind: string }) => t.kind === 'tool')).toBe(true)
    expect(body.cards.length).toBeGreaterThan(0)
    expect(body.cards[0].kind).toBe('dish')
  })

  it('问穿什么时先查天气再组合（两轮工具）', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': UID },
      payload: { text: '今天穿什么' },
    })
    const body = res.json()
    const names = body.usedTools.map((t: { name: string }) => t.name)
    expect(names).toContain('get_weather')
    expect(names).toContain('compose_outfits')
    expect(names.indexOf('get_weather')).toBeLessThan(names.indexOf('compose_outfits'))
    expect(body.cards.some((c: { kind: string }) => c.kind === 'outfit')).toBe(true)
  })

  it('空文本 → 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': UID },
      payload: { text: '   ' },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('DELETE /api/profile', () => {
  it('删掉用户后相关接口返回 401', async () => {
    await app.inject({ method: 'DELETE', url: '/api/profile', headers: { 'x-user-id': UID } })
    const res = await app.inject({ method: 'GET', url: '/api/profile', headers: { 'x-user-id': UID } })
    expect(res.statusCode).toBe(401)
  })
})

describe('部署相关', () => {
  it('GET /api/health 返回能力状态', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    expect(res.statusCode).toBe(200)
    const b = res.json()
    expect(b.ok).toBe(true)
    expect(typeof b.agent).toBe('boolean')
  })

  it('配了 INVITE_CODES 后，不带邀请码建用户 → 401', async () => {
    const gated = buildApp({ config: { ...cfg, inviteCodes: ['demo-1'] } })
    const bad = await gated.inject({
      method: 'POST',
      url: '/api/session',
      payload: { userId: 'x-1' },
    })
    expect(bad.statusCode).toBe(401)

    const ok = await gated.inject({
      method: 'POST',
      url: '/api/session',
      payload: { userId: 'x-1', invite: 'demo-1' },
    })
    expect(ok.statusCode).toBe(200)
  })

  it('未知 /api 路径返回 JSON 404，不会落到前端', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('BAD_REQUEST')
  })

  it('超过每分钟上限 → 429', async () => {
    const tiny = buildApp({ config: { ...cfg, rateLimitPerMin: 2 } })
    await tiny.inject({ method: 'GET', url: '/api/health' })
    await tiny.inject({ method: 'GET', url: '/api/health' })
    const third = await tiny.inject({ method: 'GET', url: '/api/health' })
    expect(third.statusCode).toBe(429)
    expect(third.json().error.code).toBe('RATE_LIMITED')
  })
})

describe('没 key 且没开 mock：关掉能力，不返回假数据', () => {
  it('天气接口 503，而不是给一个假温度', async () => {
    const off = buildApp({
      config: { ...cfg, useMock: false, weatherKey: undefined, llmKey: undefined, visionKey: undefined },
    })
    await off.inject({ method: 'POST', url: '/api/session', payload: { userId: 'n-1' } })
    const res = await off.inject({
      method: 'GET',
      url: '/api/weather?city=北京&date=2026-11-29',
      headers: { 'x-user-id': 'n-1' },
    })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe('NOT_CONFIGURED')
  })

  it('health 如实报告能力为 false', async () => {
    const off = buildApp({
      config: { ...cfg, useMock: false, weatherKey: undefined, llmKey: undefined, visionKey: undefined },
    })
    const res = await off.inject({ method: 'GET', url: '/api/health' })
    expect(res.json()).toMatchObject({ agent: false, weather: false, vision: false, mock: false })
  })

  it('agent 接口返回 degraded/not-configured，而不是假装回答', async () => {
    const off = buildApp({
      config: { ...cfg, useMock: false, llmKey: undefined },
    })
    await off.inject({ method: 'POST', url: '/api/session', payload: { userId: 'n-2' } })
    const res = await off.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': 'n-2' },
      payload: { text: '今天穿什么' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ kind: 'degraded', reason: 'not-configured' })
  })
})

describe('配了 key 就走真实服务（这条以前是反的）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('LLM_KEY 存在时真的去请求 /chat/completions，不再用 mock', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(String(url))
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '已经帮你安排好了。' } }],
            usage: { prompt_tokens: 30, completion_tokens: 8 },
          }),
          { status: 200 },
        )
      }),
    )

    const real = buildApp({
      config: { ...cfg, llmKey: 'test-key', llmBaseUrl: 'https://llm.test/v1', llmModel: 'test-model' },
    })
    await real.inject({ method: 'POST', url: '/api/session', payload: { userId: 'r-1' } })

    const res = await real.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': 'r-1' },
      payload: { text: '今天穿什么' },
    })

    expect(res.statusCode).toBe(200)
    expect(urls.some((u) => u === 'https://llm.test/v1/chat/completions')).toBe(true)
    expect(res.json().kind).toBe('text')
    expect(res.json().text).toBe('已经帮你安排好了。')
    // 没有调任何工具，所以 usedTools 为空——但请求确实打到了模型
    expect(res.json().trace.turns.some((t: { kind: string }) => t.kind === 'llm')).toBe(true)
  })

  it('模型超时 → degraded，而不是 5xx', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      }),
    )
    const real = buildApp({ config: { ...cfg, llmKey: 'k', llmBaseUrl: 'https://llm.test/v1' } })
    await real.inject({ method: 'POST', url: '/api/session', payload: { userId: 'r-2' } })
    const res = await real.inject({
      method: 'POST',
      url: '/api/agent',
      headers: { 'x-user-id': 'r-2' },
      payload: { text: '今天穿什么' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().kind).toBe('degraded')
    expect(String(res.json().reason)).toContain('llm')
  })

  it('天气不可用时，体检仍给室内结论（outdoor 为 null）', async () => {
    const noWeather = buildApp({
      config: cfg,
      weather: {
        async fetch() {
          throw new Error('天气挂了')
        },
      },
    })
    await noWeather.inject({ method: 'POST', url: '/api/session', payload: { userId: 'w-1' } })

    const boundary = '----w'
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      Buffer.from('fake-jpeg'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])

    const res = await noWeather.inject({
      method: 'POST',
      url: '/api/check',
      headers: { 'x-user-id': 'w-1', 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.outdoor).toBeNull()
    expect(body.mode).toBeNull()
    expect(body.indoor.verdict).toBeDefined()
  })
})

describe('.env 读取', () => {
  it('解析 KEY=VALUE，且不覆盖已有环境变量', async () => {
    const { loadEnvFile } = await import('../src/env-file.js')
    const { writeFileSync, mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')

    const dir = mkdtempSync(join(tmpdir(), 'env-'))
    const file = join(dir, '.env')
    writeFileSync(file, '# 注释\nA_TEST_KEY=abc\nB_TEST_KEY="带引号"\nEXISTING=会覆盖\n')

    process.env.EXISTING = '原值'
    loadEnvFile(file)

    expect(process.env.A_TEST_KEY).toBe('abc')
    expect(process.env.B_TEST_KEY).toBe('带引号')
    expect(process.env.EXISTING).toBe('原值')
  })
})

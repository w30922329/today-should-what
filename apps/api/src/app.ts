import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import type { WeatherSnapshot } from '@app/shared'
import { loadConfig, type AppConfig } from './config.js'
import { ApiError } from './errors.js'
import { openDb, rowToProfile, OFFICE_TEMP_TO_INDOOR, type Db, type ProfileRow } from './db.js'
import {
  createMockWeather,
  createQWeather,
  createWttr,
  normalizeCity,
  type WeatherProvider,
} from './providers/weather.js'
import { createMockVision, createQwenVision, type VisionProvider } from './providers/vision.js'
import { createMockLlm, createOpenAiCompatLlm, type LlmProvider } from './providers/llm.js'
import { evaluateCheck } from './check-eval.js'
import { runAgent } from './agent/loop.js'

export interface AppDeps {
  db?: Db
  weather?: WeatherProvider
  vision?: VisionProvider
  llm?: LlmProvider
  config?: AppConfig
  now?: () => number
}

const SessionBody = z.object({
  userId: z.string().min(1).max(64),
  invite: z.string().max(64).optional(),
})

const ProfilePatch = z.object({
  city: z.string().max(32).nullable().optional(),
  commute: z.enum(['步行', '骑行', '公交地铁', '开车']).optional(),
  coldTolerance: z.enum(['怕冷', '正常', '怕热']).optional(),
  scenePref: z.enum(['通勤为主', '休闲为主', '都要']).optional(),
  officeTemp: z.enum(['偏冷', '正常', '偏热']).optional(),
  indoorTemp: z.number().min(16).max(28).optional(),
  dietTags: z.array(z.enum(['辣', '牛羊肉', '海鲜', '内脏', '香菜', '素食', '清真'])).optional(),
})

function body<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw)
  if (!r.success) {
    throw new ApiError('BAD_REQUEST', '参数不合法')
  }
  return r.data
}

function userIdOf(req: FastifyRequest): string {
  const id = req.headers['x-user-id']
  if (typeof id !== 'string' || id.length === 0) {
    throw new ApiError('UNKNOWN_USER', '缺少用户标识')
  }
  return id
}

export function buildApp(deps: AppDeps = {}): FastifyInstance {
  const config = deps.config ?? loadConfig()
  const db = deps.db ?? openDb(config.dbPath)
  // 有 key 用真实服务；没有 key 时：
  //   USE_MOCK=true → 假数据（仅测试/纯 UI 调试）
  //   否则        → 该能力直接关闭，接口返回 503，前端据此隐藏入口
  // 绝不默认回退假数据：那会让「看起来能用」掩盖「其实没接」。
  const realWeather = (): WeatherProvider | null => {
    if (config.weatherProvider === 'qweather' && config.weatherKey) {
      return createQWeather({
        apiKey: config.weatherKey,
        host: config.weatherHost,
        geoHost: config.weatherGeoHost,
      })
    }
    if (config.weatherProvider === 'wttr') return createWttr()
    return null
  }

  const weather: WeatherProvider | null =
    deps.weather ?? (config.useMock ? createMockWeather() : realWeather())

  const vision: VisionProvider | null =
    deps.vision ??
    (config.visionKey
      ? createQwenVision({
          apiKey: config.visionKey,
          baseUrl: config.visionBaseUrl,
          model: config.visionModel,
        })
      : config.useMock
        ? createMockVision()
        : null)

  const llm: LlmProvider | null =
    deps.llm ??
    (config.llmKey
      ? createOpenAiCompatLlm({
          apiKey: config.llmKey,
          baseUrl: config.llmBaseUrl,
          model: config.llmModel,
        })
      : config.useMock
        ? createMockLlm()
        : null)

  const requireWeather = (): WeatherProvider => {
    if (!weather) throw new ApiError('NOT_CONFIGURED', '天气服务未配置，请手动输入体感温度')
    return weather
  }
  const requireVision = (): VisionProvider => {
    if (!vision) throw new ApiError('NOT_CONFIGURED', '体检服务未配置')
    return vision
  }
  const now = deps.now ?? Date.now

  const app = Fastify({ logger: false })

  app.register(multipart, { limits: { fileSize: 6 * 1024 * 1024, files: 1 } })

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) {
      reply.status(err.status).send(err.toBody(config.isProd))
      return
    }
    const fastifyErr = err as { statusCode?: number; message?: string }
    if (fastifyErr.statusCode === 413) {
      const e = new ApiError('IMAGE_TOO_LARGE', '图片超过 6MB')
      reply.status(e.status).send(e.toBody(config.isProd))
      return
    }
    reply.status(500).send({
      error: { code: 'INTERNAL', message: '服务出了点问题，稍后再试' },
    })
  })

  const ensureUser = (id: string): void => {
    const row = db.prepare('SELECT id FROM user WHERE id = ?').get(id)
    if (!row) throw new ApiError('UNKNOWN_USER', '用户不存在')
  }

  // ---------- 限流（内存，单进程足够） ----------
  const hits = new Map<string, { n: number; reset: number }>()
  const checkQuota = new Map<string, { n: number; day: string }>()

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return
    const ip = req.ip
    const t = now()
    const rec = hits.get(ip)
    if (!rec || t > rec.reset) {
      hits.set(ip, { n: 1, reset: t + 60_000 })
      return
    }
    rec.n += 1
    if (rec.n > config.rateLimitPerMin) {
      throw new ApiError('RATE_LIMITED', '请求太频繁了，稍等一下')
    }
  })

  // ---------- 健康检查（云平台探活用 + 前端据此隐藏入口） ----------
  app.get('/api/health', async () => ({
    ok: true,
    agent: Boolean(llm) && config.agentEnabled,
    weather: Boolean(weather),
    vision: Boolean(vision),
    llm: Boolean(llm),
    mock: config.useMock,
  }))


  const ensureProfileRow = (id: string): ProfileRow => {
    const existing = db.prepare('SELECT * FROM profile WHERE user_id = ?').get(id) as
      | ProfileRow
      | undefined
    if (existing) return existing
    db.prepare("INSERT INTO profile (user_id, city, updated_at) VALUES (?, '北京', ?)").run(
      id,
      new Date(now()).toISOString(),
    )
    return db.prepare('SELECT * FROM profile WHERE user_id = ?').get(id) as ProfileRow
  }

  // ---------- session ----------
  app.post('/api/session', async (req) => {
    const { userId, invite } = body(SessionBody, req.body)

    // 门禁：配了 INVITE_CODES 就必须带对的码。5 人以内，靠这个挡住外人
    if (config.inviteCodes.length > 0) {
      if (!invite || !config.inviteCodes.includes(invite)) {
        throw new ApiError('UNKNOWN_USER', '邀请码不正确')
      }
    }

    const iso = new Date(now()).toISOString()
    const exists = db.prepare('SELECT id FROM user WHERE id = ?').get(userId)
    if (exists) {
      db.prepare('UPDATE user SET last_seen_at = ? WHERE id = ?').run(iso, userId)
    } else {
      db.prepare('INSERT INTO user (id, invite_code, created_at, last_seen_at) VALUES (?,?,?,?)').run(
        userId,
        invite ?? null,
        iso,
        iso,
      )
    }
    return { userId }
  })

  // ---------- profile ----------
  app.get('/api/profile', async (req) => {
    const id = userIdOf(req)
    ensureUser(id)
    return rowToProfile(ensureProfileRow(id))
  })

  app.put('/api/profile', async (req) => {
    const id = userIdOf(req)
    ensureUser(id)
    const patch = body(ProfilePatch, req.body)
    const row = ensureProfileRow(id)

    const fields: string[] = []
    const values: unknown[] = []

    const set = (col: string, v: unknown): void => {
      fields.push(`${col} = ?`)
      values.push(v)
    }

    if (patch.city !== undefined) set('city', patch.city)
    if (patch.commute !== undefined) set('commute', patch.commute)
    if (patch.coldTolerance !== undefined) set('cold_tolerance', patch.coldTolerance)
    if (patch.scenePref !== undefined) set('scene_pref', patch.scenePref)
    if (patch.dietTags !== undefined) set('diet_tags', JSON.stringify(patch.dietTags))

    // 一致性规则：只传 officeTemp 时同步 indoorTemp；两个都传以 indoorTemp 为准
    if (patch.officeTemp !== undefined) set('office_temp', patch.officeTemp)
    if (patch.indoorTemp !== undefined) {
      set('indoor_temp', patch.indoorTemp)
    } else if (patch.officeTemp !== undefined) {
      set('indoor_temp', OFFICE_TEMP_TO_INDOOR[patch.officeTemp] ?? row.indoor_temp)
    }

    set('updated_at', new Date(now()).toISOString())
    values.push(id)
    db.prepare(`UPDATE profile SET ${fields.join(', ')} WHERE user_id = ?`).run(...(values as never[]))

    return { ok: true }
  })

  // ---------- weather ----------
  app.get('/api/weather', async (req) => {
    const id = userIdOf(req)
    ensureUser(id)
    const q = req.query as { city?: string; date?: string }
    if (!q.city || !q.date || !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) {
      throw new ApiError('BAD_REQUEST', '需要 city 与 date')
    }
    const city = normalizeCity(q.city)

    const cached = db
      .prepare('SELECT payload, fetched_at FROM weather_cache WHERE city = ? AND date = ?')
      .get(city, q.date) as { payload: string; fetched_at: string } | undefined

    if (cached) {
      const age = now() - Date.parse(cached.fetched_at)
      if (age < 30 * 60 * 1000) return JSON.parse(cached.payload) as WeatherSnapshot
    }

    const snap = await requireWeather().fetch(city, q.date)
    db.prepare(
      'INSERT OR REPLACE INTO weather_cache (city, date, payload, fetched_at) VALUES (?,?,?,?)',
    ).run(city, q.date, JSON.stringify(snap), new Date(now()).toISOString())
    return snap
  })

  // ---------- check ----------
  app.post('/api/check', async (req) => {
    const id = userIdOf(req)
    ensureUser(id)
    const profile = rowToProfile(ensureProfileRow(id))

    // 体检每次要花钱，按 IP 每天限额
    const today = new Date(now()).toISOString().slice(0, 10)
    const quota = checkQuota.get(req.ip)
    if (!quota || quota.day !== today) {
      checkQuota.set(req.ip, { n: 1, day: today })
    } else {
      quota.n += 1
      if (quota.n > config.checkDailyCap) {
        throw new ApiError('RATE_LIMITED', '今天的体检次数用完了，明天再来')
      }
    }

    // 先确认视觉可用，避免白花一次调用；再取天气，取不到就只给室内判断
    const v = requireVision()

    const file = await req.file()
    if (!file) throw new ApiError('IMAGE_INVALID', '没有收到图片')
    const buf = await file.toBuffer()
    if (buf.length === 0) throw new ApiError('IMAGE_INVALID', '图片为空')

    // 照片只在这里存在一次，不落盘、不入库、不进日志（ADR-4）
    const detection = await v.detectOutfit(buf)

    const q = req.query as { city?: string; date?: string }
    const date = q.date ?? new Date(now()).toISOString().slice(0, 10)
    const city = q.city ?? profile.city ?? '北京'

    let snap = null
    try {
      snap = await requireWeather().fetch(normalizeCity(city), date)
    } catch {
      // 天气拿不到不该让体检整体失败：室内那条结论不依赖天气
      snap = null
    }

    return evaluateCheck(detection, {
      weather: snap,
      tIn: profile.indoorTemp,
      commute: profile.commute,
      cold: profile.coldTolerance,
    })
  })

  // ---------- agent ----------
  app.post('/api/agent', async (req) => {
    const id = userIdOf(req)
    ensureUser(id)
    const profile = rowToProfile(ensureProfileRow(id))
    const b = req.body as { text?: string; sessionId?: string } | undefined
    const text = (b?.text ?? '').trim()
    if (text.length === 0 || text.length > 200) {
      throw new ApiError('BAD_REQUEST', '说点什么，200 字以内')
    }
    if (!config.agentEnabled || !llm) {
      // 业务正常态，不用 5xx（docs/04-spec.md §3.2）
      return {
        kind: 'degraded' as const,
        usedTools: [],
        cards: [],
        reason: llm ? 'disabled' : 'not-configured',
      }
    }

    const { reply } = await runAgent(
      {
        sessionId: b?.sessionId ?? id,
        text,
        now: now(),
        seed: `${new Date(now()).toISOString().slice(0, 10)}|${id}`,
        context: {
          city: profile.city,
          indoorTemp: profile.indoorTemp,
          commute: profile.commute,
        },
      },
      llm,
      {
        weather:
          weather ??
          ({
            async fetch() {
              throw new ApiError('NOT_CONFIGURED', '天气服务未配置')
            },
          } as WeatherProvider),
        now: now(),
        seed: String(now()),
        dietTags: profile.dietTags,
        indoorTemp: profile.indoorTemp,
        commute: profile.commute,
        cold: profile.coldTolerance,
      },
    )
    return reply
  })

  app.delete('/api/profile', async (req) => {
    const id = userIdOf(req)
    db.prepare('DELETE FROM profile WHERE user_id = ?').run(id)
    db.prepare('DELETE FROM user WHERE id = ?').run(id)
    return { ok: true }
  })

  // ---------- 静态托管 + SPA 回退 ----------
  // ADR-5：一个进程同时服务前端与接口，同源、无 CORS、只需一个端口
  const webRoot = resolve(config.webDist)
  const hasWeb = existsSync(webRoot)

  if (hasWeb) {
    // wildcard:false 会为每个文件注册精确路由（含 / → index.html），不要再手动注册 '/'
    app.register(fastifyStatic, { root: webRoot, wildcard: false })
  }

  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/')) {
      reply.status(404).send({ error: { code: 'BAD_REQUEST', message: '接口不存在' } })
      return
    }
    if (hasWeb) {
      await reply.sendFile('index.html')
      return
    }
    reply.status(503).send({
      error: { code: 'INTERNAL', message: '前端还没有构建，先跑 pnpm build:web' },
    })
  })

  return app
}

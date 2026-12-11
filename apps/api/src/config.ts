export interface AppConfig {
  port: number
  dbPath: string
  weatherKey?: string
  /** qweather = 和风（需 key，有预警）；wttr = wttr.in（免 key，无预警）；none = 关闭 */
  weatherProvider: 'qweather' | 'wttr' | 'none'
  weatherHost: string
  weatherGeoHost: string
  visionKey?: string
  visionModel: string
  visionBaseUrl: string
  llmKey?: string
  llmModel: string
  llmBaseUrl: string
  agentEnabled: boolean
  isProd: boolean
  /**
   * 显式开启假数据。只用于测试与纯 UI 调试。
   * 默认 false：没有 key 就把能力关掉，而不是静默返回假数据。
   */
  useMock: boolean
  /** 门禁：非空时，POST /api/session 必须带匹配的 invite */
  inviteCodes: string[]
  /** 前端构建产物目录，由同一个进程托管 */
  webDist: string
  /** 每 IP 每分钟请求上限，防误用与滥用 */
  rateLimitPerMin: number
  /** 每 IP 每天体检次数上限，保护视觉模型额度 */
  checkDailyCap: number
}

/** 三个 key 任一缺失只降级对应能力，不阻止启动（PRD G6） */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const codes = (env.INVITE_CODES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  // 阿里云百炼/DashScope 的官方变量名。一个 key 同时管文本与视觉，
  // 所以没单独配 LLM_KEY / VISION_KEY 时直接复用它。
  const dashscope = env.DASHSCOPE_API_KEY?.trim()
  const llmKey = env.LLM_KEY?.trim() || dashscope
  const visionKey = env.VISION_KEY?.trim() || dashscope

  // 和风新版给的是「专属 API Host」，它同时服务天气与 GeoAPI；
  // 老的公共域名才是 geoapi/ devapi 分开的。所以默认让 geo 跟随 host。
  const weatherHost = (env.WEATHER_HOST ?? 'https://devapi.qweather.com').replace(/\/+$/u, '')
  const weatherGeoHost = (env.WEATHER_GEO_HOST ?? weatherHost).replace(/\/+$/u, '')

  // 天气源优先级：显式指定 > 有和风 key 用和风 > 都没有则关闭
  const explicitProvider = env.WEATHER_PROVIDER?.trim().toLowerCase()
  const weatherProvider: AppConfig['weatherProvider'] =
    explicitProvider === 'wttr' || explicitProvider === 'none' || explicitProvider === 'qweather'
      ? explicitProvider
      : env.WEATHER_KEY
        ? 'qweather'
        : 'none'

  return {
    port: Number(env.PORT ?? 3000),
    dbPath: env.DB_PATH ?? ':memory:',
    ...(env.WEATHER_KEY ? { weatherKey: env.WEATHER_KEY.trim() } : {}),
    weatherProvider,
    weatherHost,
    weatherGeoHost,
    ...(visionKey ? { visionKey } : {}),
    visionModel: env.VISION_MODEL ?? 'qwen-vl-plus',
    visionBaseUrl:
      env.VISION_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    ...(llmKey ? { llmKey } : {}),
    llmModel: env.LLM_MODEL ?? 'qwen-turbo',
    llmBaseUrl: env.LLM_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    agentEnabled: env.AGENT_ENABLED !== 'false',
    isProd: env.NODE_ENV === 'production',
    useMock: env.USE_MOCK === 'true',
    inviteCodes: codes,
    webDist: env.WEB_DIST ?? 'apps/web/dist',
    rateLimitPerMin: Number(env.RATE_LIMIT_PER_MIN ?? 60),
    checkDailyCap: Number(env.CHECK_DAILY_CAP ?? 50),
  }
}

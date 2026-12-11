import type { WeatherSnapshot } from '@app/shared'
import { ApiError } from '../errors.js'

export interface WeatherProvider {
  fetch(city: string, date: string): Promise<WeatherSnapshot>
}

/** 城市归一：上海市 / 上海 浦东 → 上海 */
export function normalizeCity(raw: string): string {
  return raw.trim().replace(/(市|区|县)$/u, '').split(/[\s,，]/u)[0] ?? raw.trim()
}

const TIMEOUT_MS = 4000

async function getJson<T>(url: string): Promise<T> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: ac.signal })
    if (!res.ok) throw new ApiError('UPSTREAM_FAILED', `天气接口返回 ${res.status}`)
    return (await res.json()) as T
  } catch (e) {
    if (ac.signal.aborted) throw new ApiError('UPSTREAM_TIMEOUT', '天气接口超时')
    if (e instanceof ApiError) throw e
    throw new ApiError('UPSTREAM_FAILED', `天气请求失败：${String(e)}`)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 和风天气。必须拿 feelsLike（体感温度），这是双层保暖模型的输入。
 * 城市名要先换 LocationID，所以一次抓取是 4 个请求：
 * geo 查 id → now 拿体感 → 3d 拿最高最低 → warning 拿预警。
 */
export function createQWeather(opts: { apiKey: string; geoHost?: string; host?: string }): WeatherProvider {
  const geoHost = (opts.geoHost ?? 'https://geoapi.qweather.com').replace(/\/+$/u, '')
  const host = (opts.host ?? 'https://devapi.qweather.com').replace(/\/+$/u, '')
  const key = encodeURIComponent(opts.apiKey)

  return {
    async fetch(rawCity, date) {
      const city = normalizeCity(rawCity)

      const geo = await getJson<{ code: string; location?: Array<{ id: string; name: string }> }>(
        `${geoHost}/v2/city/lookup?location=${encodeURIComponent(city)}&number=1&key=${key}`,
      )
      const loc = geo.location?.[0]
      if (geo.code !== '200' || !loc) {
        throw new ApiError('UPSTREAM_FAILED', `找不到城市「${city}」的天气`)
      }

      const [now, daily, warn] = await Promise.all([
        getJson<{
          code: string
          now?: {
            temp: string
            feelsLike: string
            text: string
            humidity: string
            windScale: string
          }
        }>(`${host}/v7/weather/now?location=${loc.id}&key=${key}`),
        getJson<{
          code: string
          daily?: Array<{ tempMax: string; tempMin: string; precip: string }>
        }>(`${host}/v7/weather/3d?location=${loc.id}&key=${key}`),
        getJson<{
          code: string
          warning?: Array<{ title: string; typeName: string; level: string }>
        }>(`${host}/v7/warning/now?location=${loc.id}&key=${key}`).catch(() => ({ code: '200', warning: [] })),
      ])

      if (now.code !== '200' || !now.now) {
        throw new ApiError('UPSTREAM_FAILED', '天气数据不完整')
      }

      const feels = Number(now.now.feelsLike)
      if (!Number.isFinite(feels)) {
        // 没有体感温度就没法算内搭，宁可报错走降级
        throw new ApiError('UPSTREAM_FAILED', '天气接口没给体感温度')
      }

      const d0 = daily.daily?.[0]

      return {
        city: loc.name,
        date,
        temp: Number(now.now.temp),
        feelsLike: feels,
        tempMax: Number(d0?.tempMax ?? now.now.temp),
        tempMin: Number(d0?.tempMin ?? now.now.temp),
        humidity: Number.isFinite(Number(now.now.humidity)) ? Number(now.now.humidity) : null,
        windScale: now.now.windScale,
        precipProb: Number.isFinite(Number(d0?.precip)) ? Number(d0?.precip) : 0,
        text: now.now.text,
        alerts: (warn.warning ?? []).map((w) => ({ type: w.typeName, level: w.level, title: w.title })),
        fetchedAt: new Date().toISOString(),
      }
    },
  }
}

/** Mock：无 WEATHER_KEY 时使用，让开发期完全不依赖外部服务 */
export function createMockWeather(): WeatherProvider {
  return {
    async fetch(city, date) {
      return {
        city: normalizeCity(city),
        date,
        temp: 8,
        feelsLike: 6,
        tempMax: 11,
        tempMin: 3,
        humidity: 55,
        windScale: '3-4',
        precipProb: 10,
        text: '多云',
        alerts: [],
        fetchedAt: new Date().toISOString(),
      }
    },
  }
}

// ---------- wttr.in：免 key ----------

/** km/h → 风力等级（近似蒲福风级） */
function beaufort(kmph: number): string {
  const table = [0, 1, 5, 11, 19, 28, 38, 49, 61, 74, 88, 102, 117]
  for (let i = table.length - 1; i >= 0; i -= 1) {
    if (kmph > table[i]!) return String(i)
  }
  return '0'
}

const ZH: Array<[RegExp, string]> = [
  [/thunder/iu, '雷阵雨'],
  [/heavy rain/iu, '大雨'],
  [/moderate rain/iu, '中雨'],
  [/light rain|patchy rain|drizzle/iu, '小雨'],
  [/snow|sleet|blizzard/iu, '雪'],
  [/overcast/iu, '阴'],
  [/partly cloudy/iu, '多云'],
  [/cloudy/iu, '多云'],
  [/mist|fog/iu, '雾'],
  [/haze|smoky|smoke/iu, '雾霾'],
  [/clear|sunny/iu, '晴'],
]

function toZh(desc: string): string {
  for (const [re, zh] of ZH) if (re.test(desc)) return zh
  return desc
}

/**
 * wttr.in —— 免费、免 key、支持中文城市名。
 * 局限：没有气象预警字段（alerts 恒为空），且它是社区服务，
 * 不适合当作长期生产依赖；拿到和风 key 后把 WEATHER_PROVIDER 改回 qweather 即可。
 */
export function createWttr(): WeatherProvider {
  return {
    async fetch(rawCity, date) {
      const city = normalizeCity(rawCity)
      const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1`

      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 8000)
      let json: {
        current_condition?: Array<Record<string, unknown>>
        weather?: Array<{
          maxtempC?: string
          mintempC?: string
          hourly?: Array<{ chanceofrain?: string }>
        }>
        nearest_area?: Array<{ areaName?: Array<{ value?: string }> }>
      }
      try {
        const res = await fetch(url, { signal: ac.signal, headers: { accept: 'application/json' } })
        if (!res.ok) throw new ApiError('UPSTREAM_FAILED', `wttr.in 返回 ${res.status}`)
        json = (await res.json()) as typeof json
      } catch (e) {
        if (ac.signal.aborted) throw new ApiError('UPSTREAM_TIMEOUT', '天气接口超时')
        if (e instanceof ApiError) throw e
        throw new ApiError('UPSTREAM_FAILED', `天气请求失败：${String(e)}`)
      } finally {
        clearTimeout(timer)
      }

      const cur = json.current_condition?.[0]
      if (!cur) throw new ApiError('UPSTREAM_FAILED', `查不到「${city}」的天气`)

      const feels = Number(cur.FeelsLikeC)
      if (!Number.isFinite(feels)) throw new ApiError('UPSTREAM_FAILED', '天气接口没给体感温度')

      const today = json.weather?.[0]
      const rain = (today?.hourly ?? [])
        .map((h) => Number(h.chanceofrain))
        .filter((n) => Number.isFinite(n))
      const descRaw = String(
        (cur.weatherDesc as Array<{ value?: string }> | undefined)?.[0]?.value ?? '',
      )

      return {
        // 用用户输入的城市名，不用 nearest_area 的英文名（会显示成 Beijing）
        city,
        date,
        temp: Number(cur.temp_C),
        feelsLike: feels,
        tempMax: Number(today?.maxtempC ?? cur.temp_C),
        tempMin: Number(today?.mintempC ?? cur.temp_C),
        humidity: Number.isFinite(Number(cur.humidity)) ? Number(cur.humidity) : null,
        windScale: beaufort(Number(cur.windspeedKmph ?? 0)),
        precipProb: rain.length > 0 ? Math.max(...rain) : 0,
        text: toZh(descRaw),
        // wttr.in 不提供气象预警：极端天气规则不会触发，这是已知降级
        alerts: [],
        fetchedAt: new Date().toISOString(),
      }
    },
  }
}

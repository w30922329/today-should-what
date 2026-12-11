import type { AgentReply, UserProfile, WeatherSnapshot } from '@app/shared'

const BASE = ''

export class ApiFail extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiFail'
  }
}

let uid = ''

export function setUid(id: string): void {
  uid = id
}

let onUserLost: (() => void) | undefined

/** 服务端认不出当前用户时的回调，由 store 注册 */
export function setUserLostHandler(fn: () => void): void {
  onUserLost = fn
}

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-user-id': uid, ...((init.headers as Record<string, string>) ?? {}) }
  const res = await fetch(BASE + path, { ...init, headers })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) {
    const code = data?.error?.code ?? 'INTERNAL'
    // 服务端换库（例如刚挂上 Volume）后，浏览器里的旧 uid 就查无此人了。
    // 交给上层重建会话，别让用户卡在「用户不存在」。
    if (code === 'USER_NOT_FOUND') onUserLost?.()
    throw new ApiFail(code, data?.error?.message ?? '请求失败')
  }
  return data as T
}

export const api = {
  health: () =>
    req<{ ok: boolean; agent: boolean; weather: boolean; vision: boolean; llm: boolean; mock: boolean }>(
      '/api/health',
    ),

  session: (userId: string, invite?: string) =>
    req<{ userId: string }>('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, invite }),
    }),

  profile: () => req<UserProfile>('/api/profile'),

  saveProfile: (patch: Partial<UserProfile>) =>
    req<{ ok: true }>('/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  weather: (city: string, date: string) =>
    req<WeatherSnapshot>(`/api/weather?city=${encodeURIComponent(city)}&date=${date}`),

  check: async (file: File) => {
    const fd = new FormData()
    fd.append('image', file)
    return req<{
      innerWarmth: number
      outerWarmth: number
      mode: string
      indoor: { verdict: string; delta: number }
      outdoor: { verdict: string; delta: number }
      message?: string
    }>('/api/check', { method: 'POST', body: fd })
  },

  agent: (text: string) =>
    req<AgentReply>('/api/agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    }),
}

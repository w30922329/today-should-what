import { reactive } from 'vue'
import type { AgentReply, UserProfile } from '@app/shared'
import { api, setUid, setUserLostHandler } from './api'

export type View = 'home' | 'dish' | 'outfit' | 'settings' | 'agent'

export const DEFAULT_PROFILE: UserProfile = {
  city: null,
  commute: '步行',
  coldTolerance: '正常',
  scenePref: '都要',
  officeTemp: '正常',
  indoorTemp: 21,
  dietTags: [],
  updatedAt: new Date(0).toISOString(),
}

const UID_KEY = 'tsw:uid'
const PROFILE_KEY = 'tsw:profile'
const INVITE_KEY = 'tsw:invite'

export const state = reactive({
  view: 'home' as View,
  uid: '',
  profile: { ...DEFAULT_PROFILE } as UserProfile,
  online: true,
  booted: false,
  /** 会话是否已建好；没建好就发业务请求会拿「用户不存在」 */
  sessionReady: false,
  /** 邀请码不通过时的提示；非空时首页显示拦截页 */
  authError: null as string | null,
  /** agent 页要处理的那句话 */
  query: '',
  agentResult: null as AgentReply | null,
  agentLoading: false,
  /**
   * 后端能力开关，来自 /api/health。
   * 没配 key 的能力后端会关掉，前端据此隐藏入口——不拿假数据糊弄。
   */
  caps: { agent: true, weather: true, vision: true, mock: false, known: false },
  /**
   * 调试模式：地址栏带 ?debug=1 才显示 agent 的 trace。
   * 普通用户不该看到工具调用过程。
   */
  debug: false,
})

function readLocal<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

/** 邀请链接 ?i=xxx → 存起来，之后每次启动都带上 */
function resolveInvite(): string | undefined {
  const fromUrl = new URLSearchParams(location.search).get('i') ?? undefined
  if (fromUrl) {
    localStorage.setItem(INVITE_KEY, fromUrl)
    return fromUrl
  }
  return localStorage.getItem(INVITE_KEY) ?? undefined
}

/** 首页不等网络：画像与天气都在进入模块后才需要（docs/04-spec.md §4.1） */
/** 服务端换了库（例如刚挂上卷）时，旧 uid 会变成「用户不存在」。
 *  这里换一个新 uid 并重建会话，让应用自愈，而不是让用户卡在错误页。 */
async function recoverSession(): Promise<boolean> {
  const id = crypto.randomUUID()
  localStorage.setItem(UID_KEY, id)
  state.uid = id
  setUid(id)
  try {
    await api.session(id, resolveInvite())
    const p = await api.profile()
    state.profile = p
    state.online = true
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p))
    return true
  } catch {
    return false
  }
}

export async function boot(): Promise<void> {
  state.debug = new URLSearchParams(location.search).get('debug') === '1'
  setUserLostHandler(() => {
    void recoverSession()
  })

  let id = localStorage.getItem(UID_KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(UID_KEY, id)
  }
  state.uid = id
  setUid(id)

  const cached = readLocal<UserProfile>(PROFILE_KEY)
  if (cached) state.profile = cached
  state.booted = true

  const invite = resolveInvite()

  // 先问后端有哪些能力：没配 key 的入口不该出现
  try {
    const h = await api.health()
    state.caps = {
      agent: h.agent,
      weather: h.weather,
      vision: h.vision,
      mock: h.mock,
      known: true,
    }
  } catch {
    // 拿不到就按「都能用」渲染，真正调用时再降级
  }

  try {
    await api.session(id, invite)
    const p = await api.profile()
    state.profile = p
    state.online = true
    state.authError = null
    state.sessionReady = true
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p))
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (msg.includes('邀请码')) {
      state.authError = '这个链接需要邀请码。找发给你的人要一个带 ?i= 的完整链接。'
      state.online = false
      return
    }
    // 会话建不起来时换一个 uid 再试一次，避免旧 id 卡死
    if (await recoverSession()) {
      state.authError = null
      state.sessionReady = true
      return
    }
    state.online = false
  }
}

export async function saveProfile(patch: Partial<UserProfile>): Promise<void> {
  state.profile = { ...state.profile, ...patch }
  localStorage.setItem(PROFILE_KEY, JSON.stringify(state.profile))
  try {
    await api.saveProfile(patch)
  } catch {
    // 失败不回滚本地：下次启动会再同步（docs/04-spec.md §4.3）
  }
}

export function go(view: View): void {
  state.view = view
}

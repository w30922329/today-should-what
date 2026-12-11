import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { loadEnvFile } from './env-file.js'
import { buildApp } from './app.js'
import { loadConfig } from './config.js'

loadEnvFile()

const config = loadConfig()
const app = buildApp({ config })

const close = async (signal: string): Promise<void> => {
  console.log(`[info] 收到 ${signal}，正在关闭`)
  await app.close()
  process.exit(0)
}

process.on('SIGINT', () => void close('SIGINT'))
process.on('SIGTERM', () => void close('SIGTERM'))

try {
  await app.listen({ port: config.port, host: '0.0.0.0' })

  const webRoot = resolve(config.webDist)
  console.log(`[ready] 服务已启动  端口 ${config.port}`)
  console.log(
    existsSync(webRoot)
      ? `[ready] 前端已托管  ${webRoot}`
      : `[warn] 未找到前端产物（${webRoot}），只能访问 /api/*。先跑 pnpm build:web`,
  )

  const missing = [
    !config.weatherKey && 'WEATHER_KEY',
    !config.visionKey && 'VISION_KEY',
    !config.llmKey && 'LLM_KEY',
  ].filter(Boolean)
  if (config.useMock) {
    console.warn('[warn] USE_MOCK=true：全部返回演示数据，不是真实模型与天气')
  } else if (missing.length > 0) {
    console.warn(`[warn] 未配置 ${missing.join(' / ')}，对应入口对用户隐藏（不会返回假数据）`)
  } else {
    console.log(
      `[info] 已接真实服务 · llm=${config.llmModel} vision=${config.visionModel} weather=${config.weatherHost}`,
    )
  }
  if (config.inviteCodes.length === 0) {
    console.warn('[warn] 未配置 INVITE_CODES：任何拿到地址的人都能建用户，公开部署时请务必设置')
  } else {
    console.log(`[info] 邀请码已启用，共 ${config.inviteCodes.length} 个`)
  }
  console.log('[ready] 按 Ctrl+C 停止')
} catch (err) {
  console.error(err)
  process.exit(1)
}

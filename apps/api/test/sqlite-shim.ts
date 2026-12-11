import { createRequire } from 'node:module'

/**
 * Vite 的内置模块清单里还没有 node:sqlite（Node 24 新增），
 * 会把它当成普通包去解析然后报 "Failed to load url sqlite"。
 * 这里用 createRequire 把加载交回运行时，测试环境才能跑。
 */
const require = createRequire(import.meta.url)

export const DatabaseSync = require('node:sqlite').DatabaseSync as typeof import('node:sqlite').DatabaseSync

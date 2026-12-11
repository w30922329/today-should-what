import { existsSync, readFileSync } from 'node:fs'

/**
 * 极简 .env 读取。不引依赖，只支持 KEY=VALUE 与 # 注释。
 * 已存在的环境变量优先（容器里用 -e 传的不会被文件覆盖）。
 */
export function loadEnvFile(path = '.env'): void {
  if (!existsSync(path)) return
  const text = readFileSync(path, 'utf8')

  for (const line of text.split(/\r?\n/u)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq < 0) continue

    const key = t.slice(0, eq).trim()
    if (!key) continue

    let val = t.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (process.env[key] === undefined) process.env[key] = val
  }
}

import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { DietTag, UserProfile } from '@app/shared'

export type Db = DatabaseSync

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS user (
     id TEXT PRIMARY KEY,
     invite_code TEXT,
     created_at TEXT NOT NULL,
     last_seen_at TEXT
   );
   CREATE INDEX IF NOT EXISTS idx_user_invite ON user(invite_code);
   CREATE TABLE IF NOT EXISTS profile (
     user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
     city TEXT DEFAULT '北京',
     commute TEXT NOT NULL DEFAULT '步行',
     cold_tolerance TEXT NOT NULL DEFAULT '正常',
     scene_pref TEXT NOT NULL DEFAULT '都要',
     office_temp TEXT NOT NULL DEFAULT '正常',
     indoor_temp REAL NOT NULL DEFAULT 21,
     diet_tags TEXT NOT NULL DEFAULT '[]',
     updated_at TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS weather_cache (
     city TEXT NOT NULL,
     date TEXT NOT NULL,
     payload TEXT NOT NULL,
     fetched_at TEXT NOT NULL,
     PRIMARY KEY (city, date)
   );
   CREATE INDEX IF NOT EXISTS idx_weather_fetched ON weather_cache(fetched_at);`,
]

export function openDb(path = ':memory:'): Db {
  // node:sqlite 不会自动建目录，DB_PATH 指向新目录时会直接报
  // "unable to open database file"。部署时第一次挂卷最容易踩到。
  if (path !== ':memory:') {
    mkdirSync(dirname(resolve(path)), { recursive: true })
  }
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL;')
  for (const sql of MIGRATIONS) db.exec(sql)
  return db
}

/** snake_case ↔ camelCase 只在这里映射，路由层不碰列名 */
export interface ProfileRow {
  user_id: string
  city: string | null
  commute: string
  cold_tolerance: string
  scene_pref: string
  office_temp: string
  indoor_temp: number
  diet_tags: string
  updated_at: string
}

/** 没设置过城市的用户，一律按这个城市处理 */
export const DEFAULT_CITY = '北京'

export function rowToProfile(r: ProfileRow): UserProfile {
  return {
    // 老记录里 city 可能是 NULL（加默认值之前建的），这里统一按北京读，
    // 否则用户会一直看到「未设置城市」。
    city: r.city ?? DEFAULT_CITY,
    commute: r.commute as UserProfile['commute'],
    coldTolerance: r.cold_tolerance as UserProfile['coldTolerance'],
    scenePref: r.scene_pref as UserProfile['scenePref'],
    officeTemp: r.office_temp as UserProfile['officeTemp'],
    indoorTemp: r.indoor_temp,
    dietTags: JSON.parse(r.diet_tags) as DietTag[],
    updatedAt: r.updated_at,
  }
}

/** 三档 → 实际温度。只在 PUT /profile 里用，计算侧只读 indoorTemp（规则 D2） */
export const OFFICE_TEMP_TO_INDOOR: Record<string, number> = {
  偏冷: 18,
  正常: 21,
  偏热: 25,
}

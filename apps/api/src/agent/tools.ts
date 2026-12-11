import type { AgentCard, ColdTolerance, Commute, DietTag, DishIntent, Scene } from '@app/shared'
import {
  adjustOutdoorTemp,
  bandOf,
  composeOutfits,
  decideMode,
  pruneTree,
  rankCandidates,
} from '@app/domain'
import { CLUSTERS, DISHES, ITEM_MAP, OUTFITS, PALETTE_MAP, TREE } from '@app/data'
import type { WeatherProvider } from '../providers/weather.js'

export interface ToolContext {
  weather: WeatherProvider
  now: number
  seed: string
  dietTags: DietTag[]
  indoorTemp: number
  commute: Commute
  cold: ColdTolerance
}

export interface ToolResult {
  /** 该次工具返回的全部菜品 / 模板 id，供 O2 守卫比对 */
  ids: string[]
  payload: unknown
  summary: string
  /** 直接给 UI 渲染的卡片（工具产出，非模型生成） */
  cards: AgentCard[]
}

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  switch (name) {
    case 'get_weather': {
      const city = String(args.city)
      const date = String(args.date)
      const snap = await ctx.weather.fetch(city, date)
      return {
        ids: [],
        payload: snap,
        summary: `${snap.city} ${snap.date} 体感 ${snap.feelsLike}°C ${snap.text}`,
        cards: [],
      }
    }

    case 'query_dishes': {
      const intent = (args.intent ?? {}) as DishIntent
      const dietTags = (args.dietTags as DietTag[] | undefined) ?? ctx.dietTags
      const pruned = pruneTree({ tree: TREE, clusters: CLUSTERS, dishes: DISHES, dietTags })
      if (pruned.empty) {
        return { ids: [], payload: { clusters: [] }, summary: '忌口后无可选菜品', cards: [] }
      }

      // 按意图把簇筛掉。不筛的话会把 16 簇全丢给模型，
      // 它自己从里面挑，但卡片只能取前几条，两边就对不上（真实调用时踩过）。
      const wanted = CLUSTERS.filter((c) => {
        if (intent.form && c.form !== intent.form) return false
        if (intent.staple && c.staple !== intent.staple) return false
        if (intent.heat && c.heat !== intent.heat) return false
        if (intent.meatRatio && c.meatRatio !== intent.meatRatio) return false
        return pruned.clusterDishes.has(c.id)
      })

      const picked = wanted.length > 0 ? wanted : CLUSTERS.filter((c) => pruned.clusterDishes.has(c.id))

      const out: Array<{
        clusterId: string
        dishes: Array<{ id: string; name: string; minutes: number }>
      }> = []
      const cards: AgentCard[] = []

      for (const cluster of picked) {
        const dishIds = (pruned.clusterDishes.get(cluster.id) ?? []).filter((id) => {
          if (!intent.maxMinutes) return true
          const d = DISHES.find((x) => x.id === id)
          return d ? d.minutes <= intent.maxMinutes : false
        })
        if (dishIds.length === 0) continue

        const ranked = rankCandidates(dishIds, DISHES, {
          dietTags,
          history: [],
          now: ctx.now,
          intent,
          seed: ctx.seed,
        })
        const top = ranked.slice(0, 3)
        out.push({
          clusterId: cluster.id,
          dishes: top.map((d) => ({ id: d.id, name: d.name, minutes: d.minutes })),
        })
      }

      if (out.length === 0) {
        return { ids: [], payload: { clusters: [] }, summary: '没有同时满足这些条件的菜', cards: [] }
      }

      // 卡片按「每个簇先出第 1 道」轮转取，否则前 4 张全落在同一类簇上
      // （真实调用时出现过：模型推荐了面食，卡片却只有米饭）
      const lists = out.map((c) => c.dishes)
      for (let rank = 0; rank < 3 && cards.length < 4; rank += 1) {
        for (let i = 0; i < lists.length && cards.length < 4; i += 1) {
          const d = lists[i]![rank]
          if (!d) continue
          const cluster = picked[i]!
          cards.push({
            kind: 'dish',
            id: d.id,
            title: d.name,
            subtitle: cluster.id.replace(/\|/gu, ' · '),
            tags: [`约 ${d.minutes} 分钟`],
          })
        }
      }

      const ids = out.flatMap((c) => c.dishes.map((d) => d.id))
      return {
        ids,
        payload: { clusters: out },
        summary: `${out.length} 个菜品簇，${ids.length} 道候选`,
        cards,
      }
    }

    case 'compose_outfits': {
      const scene = (args.scene as Scene | undefined) ?? '通勤'
      const tOut = Number(args.tOut)
      const tIn = Number(args.tIn)
      const commute = (args.commute as Commute | undefined) ?? ctx.commute
      const cold = (args.cold as ColdTolerance | undefined) ?? ctx.cold
      const tOutEff = adjustOutdoorTemp(tOut, commute)
      const mode = decideMode(tOutEff, tIn)
      const band = bandOf(tOutEff)

      const result = composeOutfits(OUTFITS, ITEM_MAP, {
        mode,
        band,
        tOutRow: tOut,
        tOutEff,
        tIn,
        cold,
        commute,
        scene,
        formalityBump: 0,
        weather: null,
        items: ITEM_MAP,
        historyIds: [],
        now: ctx.now,
        seed: ctx.seed,
        palette: PALETTE_MAP,
      })

      const name = (id: string): string => ITEM_MAP.get(id)?.name ?? id
      const cards: AgentCard[] = result.outfits.map((o) => ({
        kind: 'outfit',
        id: o.id,
        title: o.inner.map(name).join(' + '),
        subtitle: o.outer ? `外层：${name(o.outer)}` : '无外层',
        tags: [mode, o.colors.join(' + ')],
      }))

      // 返回给模型的是「人话」而不是内部 id：
      // 只给 id 的话，模型要么念 id（outer-downheavy），要么自己编名字（薄针织说成厚针织）
      const readable = result.outfits.map((o) => ({
        内搭: o.inner.map(name),
        外层: o.outer ? { 名称: name(o.outer), 可否脱: o.outer ? (ITEM_MAP.get(o.outer)?.removal ?? '') : '' } : null,
        配色: o.colors,
      }))

      return {
        ids: result.outfits.map((o) => o.id),
        payload: {
          模式: mode,
          温度带: band,
          方案: readable,
          降级: result.degradations,
        },
        summary: `${mode}模式，${band}，给出 ${result.outfits.length} 套`,
        cards,
      }
    }

    case 'recall_memory':
      return { ids: [], payload: { entries: [] }, summary: '本地历史由前端持有', cards: [] }

    default:
      return { ids: [], payload: { error: 'UNKNOWN_TOOL' }, summary: `未知工具 ${name}`, cards: [] }
  }
}

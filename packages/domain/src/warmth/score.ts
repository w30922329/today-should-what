import type { Item, ItemMap, OutfitTemplate, Warmth } from '@app/shared'
import { DomainError } from '../errors.js'

const INNER_ROLES = new Set(['内搭上装', '内搭下装', '内搭鞋'])
const OUTER_ROLES = new Set(['冬季外套', '夏季外搭'])

function need(items: ItemMap, id: string): Item {
  const item = items.get(id)
  if (!item) throw new DomainError('MISSING_ITEM', id)
  return item
}

/**
 * 内搭三件 + 外套的保暖分求和。
 * 模板里不存分数，分数只来自 items（docs/02-data-model.md §5.3）。
 *
 * 这里抛的是编程/数据错误，不是用户输入错误：
 * 构建期校验（data-model V8）应保证运行时永不触发。
 */
export function computeWarmth(tpl: OutfitTemplate, items: ItemMap): Warmth {
  if (tpl.inner.length !== 3) {
    throw new DomainError('BAD_TEMPLATE', `${tpl.id} inner.length=${tpl.inner.length}`)
  }

  let inner = 0
  for (const id of tpl.inner) {
    const item = need(items, id)
    if (!INNER_ROLES.has(item.role)) {
      throw new DomainError('BAD_ROLE', `${tpl.id} 的 ${id} 是 ${item.role}，应属内搭`)
    }
    inner += item.warmth
  }

  let outer = 0
  if (tpl.outer !== null) {
    const item = need(items, tpl.outer)
    if (!OUTER_ROLES.has(item.role)) {
      throw new DomainError('BAD_ROLE', `${tpl.id} 的 ${tpl.outer} 是 ${item.role}，应属外层`)
    }
    outer = item.warmth
  }

  return { inner, outer, total: inner + outer }
}

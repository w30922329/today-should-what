import type { Item, ItemMap, OutfitTemplate } from '@app/shared'

/**
 * 测试固定装置（fixture）。
 * 目的：验证判定逻辑，不是验证真实模板质量。
 * 真实 72 套模板在 packages/data 里，由构建期校验当守门人。
 */

const it = (
  id: string,
  name: string,
  role: Item['role'],
  warmth: number,
  formality: 1 | 2 | 3 | 4,
  extra: Partial<Item> = {},
): Item => ({
  id,
  name,
  role,
  warmth,
  formality,
  colors: ['灰'],
  pattern: '纯色',
  material: '棉',
  ...extra,
})

export const ITEMS: Item[] = [
  // 内搭上装
  it('top-tee', '短袖', '内搭上装', 0, 2),
  it('top-shirt', '衬衫', '内搭上装', 1, 3),
  it('top-longtee', '长袖T', '内搭上装', 2, 2),
  it('top-hoodie', '卫衣', '内搭上装', 3, 2, { material: '针织' }),
  it('top-thinknit', '薄针织', '内搭上装', 3, 3, { material: '针织' }),
  it('top-sweater', '毛衣', '内搭上装', 5, 3, { material: '针织' }),

  // 内搭下装
  it('bot-shorts', '短裤', '内搭下装', 0, 1),
  it('bot-thinpants', '薄裤', '内搭下装', 2, 2, { material: '化纤' }),
  it('bot-jeans', '牛仔裤', '内搭下装', 3, 2, { material: '牛仔' }),
  it('bot-fleece', '加绒裤', '内搭下装', 6, 2, { material: '化纤' }),

  // 内搭鞋
  it('shoe-sandal', '凉鞋', '内搭鞋', 0, 1, { material: '皮革' }),
  it('shoe-sneaker', '运动鞋', '内搭鞋', 2, 2, { material: '化纤' }),
  it('shoe-boot', '靴', '内搭鞋', 3, 2, { material: '皮革' }),

  // 冬季外套
  it('outer-thin', '薄外套', '冬季外套', 3, 2, { removal: '通常脱', waterproof: true }),
  it('outer-trench', '风衣', '冬季外套', 4, 3, {
    removal: '必脱',
    windproof: true,
    waterproof: true,
  }),
  it('outer-fleece', '摇粒绒', '冬季外套', 5, 2, { removal: '通常脱', material: '绒' }),
  it('outer-shell', '冲锋衣', '冬季外套', 5, 2, {
    removal: '必脱',
    windproof: true,
    waterproof: true,
    breathable: true,
    material: '化纤',
  }),
  it('outer-coat', '大衣', '冬季外套', 7, 3, { removal: '必脱', material: '绒' }),
  it('outer-down', '羽绒服', '冬季外套', 9, 2, { removal: '必脱', material: '化纤' }),
  it('outer-downheavy', '厚羽绒', '冬季外套', 11, 2, { removal: '必脱', material: '化纤' }),

  // 夏季外搭
  it('wrap-sun', '防晒衣', '夏季外搭', 1, 1, { packable: true, material: '化纤' }),
  it('wrap-cardigan', '薄开衫', '夏季外搭', 2, 2, { packable: true, material: '针织' }),
  it('wrap-knitcard', '针织开衫', '夏季外搭', 4, 2, { packable: true, material: '针织' }),
]

export const ITEM_MAP: ItemMap = new Map(ITEMS.map((i) => [i.id, i]))

const tpl = (
  id: string,
  band: OutfitTemplate['band'],
  mode: OutfitTemplate['mode'],
  inner: [string, string, string],
  outer: string | null,
): OutfitTemplate => ({
  id,
  band,
  scene: '通勤',
  mode,
  inner,
  outer,
  colors: ['灰', '黑'],
})

export const P0_TEMPLATES: Record<string, OutfitTemplate> = {
  S1: tpl('p0-S1', 'T7', '冬季', ['top-longtee', 'bot-jeans', 'shoe-sneaker'], 'outer-downheavy'),
  S2: tpl('p0-S2', 'T6', '冬季', ['top-shirt', 'bot-thinpants', 'shoe-sneaker'], 'outer-down'),
  S3: tpl('p0-S3', 'T6', '冬季', ['top-longtee', 'bot-jeans', 'shoe-sneaker'], 'outer-coat'),
  S4: tpl('p0-S4', 'T4', '冬季', ['top-longtee', 'bot-jeans', 'shoe-sneaker'], 'outer-thin'),
  S5: tpl('p0-S5', 'T2', '夏季', ['top-tee', 'bot-thinpants', 'shoe-sneaker'], 'wrap-cardigan'),
  S6: tpl('p0-S6', 'T1', '夏季', ['top-tee', 'bot-thinpants', 'shoe-sneaker'], 'wrap-sun'),
  S7: tpl('p0-S7', 'T7', '冬季', ['top-longtee', 'bot-thinpants', 'shoe-sneaker'], 'outer-downheavy'),
}

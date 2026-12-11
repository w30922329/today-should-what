import type { Item } from '@app/shared'

/**
 * 抽象单品池（docs/02-data-model.md §5.2）。
 * 分数是唯一的保暖事实来源；模板只引用 id，不存分数。
 */
export const ITEMS: Item[] = [
  // ---------- 内搭上装 ----------
  {
    id: 'top-tee', name: '短袖T', role: '内搭上装', warmth: 0, formality: 2,
    colors: ['白', '黑', '灰'], pattern: '纯色', material: '棉', breathable: true,
  },
  {
    id: 'top-shirt', name: '衬衫', role: '内搭上装', warmth: 1, formality: 3,
    colors: ['白', '牛仔蓝', '藏青'], pattern: '纯色', material: '棉',
  },
  {
    id: 'top-longtee', name: '长袖T', role: '内搭上装', warmth: 2, formality: 2,
    colors: ['灰', '藏青', '黑'], pattern: '纯色', material: '棉', breathable: true,
  },
  {
    id: 'top-hoodie', name: '卫衣', role: '内搭上装', warmth: 3, formality: 2,
    colors: ['灰', '黑', '墨绿'], pattern: '纯色', material: '针织', breathable: true,
  },
  {
    id: 'top-thinknit', name: '薄针织', role: '内搭上装', warmth: 3, formality: 3,
    colors: ['驼', '黑', '藏青'], pattern: '纯色', material: '针织',
  },
  {
    id: 'top-sweater', name: '毛衣', role: '内搭上装', warmth: 5, formality: 3,
    colors: ['驼', '灰', '酒红'], pattern: '纯色', material: '针织',
  },
  {
    id: 'top-heavyknit', name: '加厚毛衣', role: '内搭上装', warmth: 6, formality: 3,
    colors: ['藏青', '黑'], pattern: '纯色', material: '针织',
  },

  // ---------- 内搭下装 ----------
  {
    id: 'bot-shorts', name: '短裤', role: '内搭下装', warmth: 0, formality: 1,
    colors: ['卡其', '黑'], pattern: '纯色', material: '棉',
  },
  {
    id: 'bot-thinpants', name: '薄裤', role: '内搭下装', warmth: 2, formality: 2,
    colors: ['黑', '卡其', '灰'], pattern: '纯色', material: '化纤',
  },
  {
    id: 'bot-slacks', name: '西裤', role: '内搭下装', warmth: 3, formality: 3,
    colors: ['黑', '藏青', '灰'], pattern: '纯色', material: '化纤',
  },
  {
    id: 'bot-jeans', name: '牛仔裤', role: '内搭下装', warmth: 3, formality: 2,
    colors: ['牛仔蓝', '黑'], pattern: '纯色', material: '牛仔',
  },
  {
    id: 'bot-fleece', name: '加绒裤', role: '内搭下装', warmth: 6, formality: 2,
    colors: ['黑', '藏青'], pattern: '纯色', material: '化纤',
  },
  {
    // 冬季运动场景缺一件"够暖且不正式"的下装，没有它 T8/运动户外凑不出 3 套
    id: 'bot-sweatpants', name: '运动裤', role: '内搭下装', warmth: 3, formality: 1,
    colors: ['灰', '黑'], pattern: '纯色', material: '化纤',
  },

  // ---------- 内搭鞋 ----------
  {
    id: 'shoe-sandal', name: '凉鞋', role: '内搭鞋', warmth: 0, formality: 1,
    colors: ['棕', '黑'], pattern: '纯色', material: '皮革',
  },
  {
    id: 'shoe-sneaker', name: '运动鞋', role: '内搭鞋', warmth: 2, formality: 2,
    colors: ['白', '黑', '灰'], pattern: '纯色', material: '化纤',
  },
  {
    id: 'shoe-boot', name: '靴', role: '内搭鞋', warmth: 3, formality: 2,
    colors: ['棕', '黑'], pattern: '纯色', material: '皮革',
  },

  // ---------- 冬季外套 ----------
  {
    id: 'outer-thin', name: '薄外套', role: '冬季外套', warmth: 3, formality: 2,
    colors: ['黑', '卡其'], pattern: '纯色', material: '化纤',
    removal: '通常脱', waterproof: true,
  },
  {
    id: 'outer-trench', name: '风衣', role: '冬季外套', warmth: 4, formality: 3,
    colors: ['驼', '藏青'], pattern: '纯色', material: '棉',
    removal: '必脱', windproof: true, waterproof: true,
  },
  {
    id: 'outer-fleece', name: '摇粒绒', role: '冬季外套', warmth: 5, formality: 2,
    colors: ['灰', '墨绿'], pattern: '纯色', material: '绒',
    removal: '通常脱',
  },
  {
    id: 'outer-shell', name: '冲锋衣', role: '冬季外套', warmth: 5, formality: 2,
    colors: ['黑', '墨绿'], pattern: '纯色', material: '化纤',
    removal: '必脱', windproof: true, waterproof: true, breathable: true,
  },
  {
    id: 'outer-coat', name: '大衣', role: '冬季外套', warmth: 7, formality: 3,
    colors: ['驼', '藏青', '灰'], pattern: '纯色', material: '绒',
    removal: '必脱',
  },
  {
    id: 'outer-down', name: '羽绒服', role: '冬季外套', warmth: 9, formality: 2,
    colors: ['黑', '藏青'], pattern: '纯色', material: '化纤',
    removal: '必脱', waterproof: true,
  },
  {
    id: 'outer-downheavy', name: '厚羽绒', role: '冬季外套', warmth: 11, formality: 2,
    colors: ['黑', '藏青'], pattern: '纯色', material: '化纤',
    removal: '必脱', waterproof: true,
  },

  // ---------- 夏季外搭 ----------
  {
    id: 'wrap-sun', name: '防晒衣', role: '夏季外搭', warmth: 1, formality: 1,
    colors: ['白', '浅粉'], pattern: '纯色', material: '化纤',
    removal: '无', packable: true,
  },
  {
    id: 'wrap-cardigan', name: '薄开衫', role: '夏季外搭', warmth: 2, formality: 2,
    colors: ['米', '灰'], pattern: '纯色', material: '针织',
    removal: '无', packable: true,
  },
  {
    id: 'wrap-knitcard', name: '针织开衫', role: '夏季外搭', warmth: 4, formality: 2,
    colors: ['驼', '藏青'], pattern: '纯色', material: '针织',
    removal: '无', packable: true,
  },
]

export const ITEM_MAP: Map<string, Item> = new Map(ITEMS.map((i) => [i.id, i]))

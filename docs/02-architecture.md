# 架构设计

| 项 | 值 |
|---|---|
| 版本 | v0.1-draft |
| 状态 | 待逐行审查 |
| 上游 | `01-prd.md` v0.6 |
| 下游 | `02-data-model.md`（下一步） |
| 关联 | `01-poc/01-warmth-calibration.md`、`01-poc/03-dish-tree-audit.md` |

> 本文每个技术选型都记录了"为什么选它、放弃了什么"。凡是没写"放弃什么"的选型，视为未完成。

---

## 1. 架构总览

```
┌─────────────────────────────────────────────────┐
│  手机浏览器（Vue 3 SPA）                          │
│                                                   │
│  ┌───────────────────────────────────────────┐   │
│  │ domain 层（纯函数，零框架依赖）              │   │
│  │  dish/     决策树遍历 + 忌口剪枝            │   │
│  │  warmth/   保暖分 + 三模式判定              │   │
│  │  outfit/   硬约束过滤 + 软约束排序 + 替换    │   │
│  └───────────────────────────────────────────┘   │
│                                                   │
│  UI 层：流程页 / 结果页 / 设置页                    │
│  本地：画像缓存、推荐历史（降权用）                  │
└──────────────────┬──────────────────────────────┘
                   │ HTTPS JSON / multipart
┌──────────────────▼──────────────────────────────┐
│  Node 单进程（Fastify）                          │
│                                                   │
│  /api/weather    → WeatherProvider（适配层）      │
│  /api/check      → VisionProvider（适配层）       │
│  /api/profile    → SQLite                        │
│  /*              静态文件（前端构建产物）           │
└─────────────────────────────────────────────────┘
```

**一句话**：规则全在前端算，后端只做三件事——藏 key、代理两个外部服务、存画像。

---

## 2. 关键架构决策（ADR）

### ADR-1 规则引擎放前端，不放后端

| 项 | 内容 |
|---|---|
| 决策 | 决策树遍历、保暖分计算、搭配组合全部在浏览器里算 |
| 理由 | ① 数据量小（决策树 ~20 节点、模板 72 套 ≈ 15KB），前端算完全够；② 搭配计算 <10ms，用户感知不到等待；③ 规则可以写成纯函数做单测，P0 的手算表能直接变成测试用例；④ 后端挂了菜品模块还能用 |
| 放弃了什么 | **放弃了"服务端热更新规则"的能力**。改一条配色规则要发前端版本。对 20 人自用项目，这个代价可接受；如果将来要频繁调规则，要把 domain 层下沉到后端或做远程配置 |
| 影响 | 静态数据必须随前端包发布（见 ADR-6），打包体积要控 |

### ADR-2 domain 层是纯函数，零框架依赖

| 项 | 内容 |
|---|---|
| 决策 | `domain/dish`、`domain/warmth`、`domain/outfit` 三个目录里不许 import Vue、不许发网络请求、不许读 localStorage、不许读当前时间 |
| 理由 | ① 可单测，无需挂载组件；② 可在 Node 里批量跑（P0 的 7 个场景表直接变成 fixture）；③ 换前端框架不用重写；④ 时间、随机、网络这些副作用必须在边界注入，否则结果不可复现 |
| 放弃了什么 | 写起来多一层参数传递（要显式传 `now`、`random`、`history`）。换来的是可测试性 |
| 机器可判定 | ESLint `no-restricted-imports` 在 `src/domain/**` 下禁止 `vue`、`axios`、`@/api/*`；`no-restricted-globals` 禁止 `Date.now`、`Math.random`、`localStorage`、`fetch` |

**这是全篇最重要的一条。** P0-A 的 7 个场景能手工算完，正是因为模型是纯函数；如果它散落在组件里，那些计算就无法复现、无法回归。

### ADR-3 外部服务走适配层，选型不成为架构依赖

| 项 | 内容 |
|---|---|
| 决策 | 定义 `WeatherProvider` 与 `VisionProvider` 两个接口，后端只依赖接口 |
| 理由 | 天气和视觉模型的供应商都会变（额度、价格、稳定性、下架）。接口收窄到"返回体感温度与预警"/"返回单品与厚薄"，换供应商只改一个实现文件 |
| 放弃了什么 | 供应商的特有能力（比如分钟级降水、多图输入）不能直接透传，需要先扩展接口 |
| 影响 | T2 的选型不再是阻塞项（见 §3.2） |

```ts
interface WeatherProvider {
  fetch(city: string, date: string): Promise<WeatherSnapshot>;
}

interface VisionProvider {
  detectOutfit(image: Buffer): Promise<OutfitDetection>;
}
```

### ADR-4 照片不落盘，由架构保证而非靠自觉

| 项 | 内容 |
|---|---|
| 决策 | 体检照片只存在于请求内存中，处理完即释放；不写临时文件、不进数据库、不进日志、不进对象存储 |
| 理由 | PRD §9.3 承诺"不落盘、不留存"。靠开发时小心是不可靠的，必须让"想落盘"变得麻烦 |
| 落地手段 | ① multer 用 `memoryStorage`，禁用 diskStorage；② 日志中间件**不记录 request body**，只记 `content-length`；③ 项目不引入对象存储 SDK；④ 加一条 CI 检查：`apps/api/src/routes/check*` 的可达依赖树里出现 `fs.write*` 即失败 |
| 放弃了什么 | 没法做"体检结果缓存"来省钱省钱。一次调用就是一次成本 |

### ADR-5 单 Node 进程同时服务静态文件与 API

| 项 | 内容 |
|---|---|
| 决策 | 前端构建产物由同一个 Fastify 进程托管，不拆静态托管 + 云函数 |
| 理由 | ① 一个进程，无 CORS、无两套域名；② 20 人规模单进程完全够；③ 本地开发和线上行为一致，不用维护两套部署配置；④ 部署面越小，出错机会越少 |
| 放弃了什么 | **放弃了 CDN 加速静态图片**。40 张菜品图走自己的进程，需要自己设 `Cache-Control`；用户分散在多地时首屏会慢于 CDN 方案 |
| 缓解 | 图片用 `immutable` + 内容 hash 文件名，一年缓存；服务进程开 gzip/brotli。若日后图片成为瓶颈，再把 `/static/img/*` 单独切到 CDN，接口不变 |

### ADR-6 静态数据随前端包发布，不打接口

| 项 | 内容 |
|---|---|
| 决策 | 决策树、菜品池、72 套模板、单品池，全部在构建时打进 JS bundle |
| 理由 | ① 省一次请求，省一个后端接口；② 版本天然对齐（数据和渲染它的代码同一版）；③ 配合 ADR-1，离线也能用菜品模块 |
| 放弃了什么 | **改数据必须重新构建发布**。加一道菜也要重新发版 |
| 体积核算 | 决策树 20 节点 ≈ 3KB；菜品 90–120 道 ≈ 12KB；模板 72 套 ≈ 15KB；单品池 20 件 ≈ 2KB。合计约 32KB 未压缩、约 9KB gzip |

### ADR-7 推荐历史存本地，画像存服务端

| 项 | 内容 |
|---|---|
| 决策 | `RecommendLog`（用于轮换降权）存 localStorage；`UserProfile` 存 SQLite |
| 理由 | ① 历史只用于"别连着推同一套"，丢了无损失；② 少一次接口；③ 画像要跨会话甚至换设备，必须存服务端 |
| 放弃了什么 | 换手机后"最近推过什么"丢失，可能第一天就推上周推过的套。可接受 |

### ADR-8 Agent 是"增强层"，不是"核心层"

| 项 | 内容 |
|---|---|
| 决策 | 在现有流程**前面**加一个 tool-calling agent，负责意图理解与流程规划；**它没有裁定权**，不能产出最终结果 |
| 理由 | ① 产品需要自然语言入口（PRD D19 与 G5）；② 但 G1（6 组内必达）和 G2（不乱搭）不能因此失守；③ 让 LLM 只做它能做好的事（语义理解、规划、调度），把可测的部分留给代码 |
| 放弃了什么 | **放弃了"纯 LLM 自主决策"那套更炫的形态**。换来的是一条可证明的降级链：LLM 挂了功能不降级 |
| 与 ADR-1 的关系 | 规则内核仍在前端。**Agent 编排在后端**（因为要藏 key），但它是可选的旁路：`/api/agent` 不可用时前端直接走原路径，不需要重试 |
| 两条硬红线 | ① Agent 只产出 `intent` 与 `tool 参数`，最终结果由规则引擎算；② 所有 agent 输出必须过 zod 校验，不合法即丢弃并降级 |
| 成本护栏 | 单次会话 LLM 调用 ≤3 次（PRD D20）；单次超时 3s 即降级；不做多轮 ReAct 循环 |

**为什么这条能成立**：agent 的输入输出都是结构化的（`intent` / `tool args`），所以它可以被完全替换成"什么都不做"——那就退回 v0.6 的纯点图流程。**增强层的前提是它能被摘掉。**

---

## 3. 技术选型

### 3.1 汇总表

| 层 | 选择 | 为什么选它 | 放弃了什么 |
|---|---|---|---|
| 前端框架 | **Vue 3 + Vite + TypeScript**（已确认） | 本项目是"一屏一屏的流程页"，SFC 把模板与逻辑放一起最直观；构建产物小；中文资料与生态充足 | React（无 Next/复杂状态需求，灵活性用不上）、Svelte（生态与后续接手面窄） |
| 样式 | **原生 CSS + CSS 变量** | 页面约 6 个，无设计系统，引入工具类框架的配置成本大于收益 | Tailwind（多一层构建与类名噪音）、组件库（引入不需要的体积与设计约束） |
| 状态管理 | **组件内 state + 一个显式流程状态机模块** | 菜品是线性流程，天然是状态机，不需要全局 store | Pinia（跨页共享状态不存在）、Redux（过度设计） |
| 后端框架 | **Node 20 + Fastify** | 单进程性能足够；插件模型简洁；TS 支持好；内置 schema 校验 | Express（中间件模型老旧、类型支持弱）、NestJS（DI 容器对本项目过重）、Go/Python（技术栈外，维护成本高） |
| 数据库 | **SQLite（better-sqlite3）** | 20 人规模；单文件，备份就是复制；零运维；同步 API 在单进程下最简 | PostgreSQL/MySQL（要独立服务与运维）、云数据库（供应商锁定 + 网络跳数） |
| 视觉模型 | **适配层 + 国内多模态（qwen-vl-plus 为首选，GLM-4V 备选）** | 需国内直连、中文场景、稳定 JSON 输出 | GPT-4o-mini（国内网络不稳）、本地 Qwen2-VL（需要 GPU，20 人规模不划算） |
| 天气 | **适配层 + 和风天气** | 有 `feelsLike`、有气象预警、国内可用、免费额度覆盖 20 人 | OpenWeatherMap（国内访问不稳）、高德天气（无体感温度字段）、心知（体感字段不确定） |
| 图片处理 | **前端 canvas 压缩 + 后端 sharp 兜底** | 前端压到 1024px 能把 5MB 降到 200KB；HEIC 需要后端转码兜底 | 只在前端处理（iOS HEIC 兜不住）、只在后端处理（白传 5MB） |
| 包管理 | **pnpm workspace** | 前后端共享类型包；硬链接省磁盘 | npm workspaces（慢）、yarn（无优势） |
| 测试 | **Vitest** | 与 Vite 同源，配置零成本；domain 纯函数测试跑得快 | Jest（需要额外 transform 配置） |
| 部署 | **单 Docker 容器** | 见 ADR-5 | 静态托管 + 云函数分离（多一套部署面）、Serverless（冷启动影响体检 5s 预算） |
| 日志 | **pino** | 结构化、快、Fastify 原生集成 | console（线上无法检索）、winston（更重） |

### 3.2 关于 T2 的结论：选型不再是阻塞项

原 TBD 是"天气 API + 视觉模型选型与 key"。ADR-3 之后，**接口先定，实现可换**：

| 阶段 | 做法 |
|---|---|
| 开发期 | 用 MockProvider 返回固定数据，完全不依赖外部服务 |
| 联调期 | GLM-4V-Flash 免费额度验正确性；和风免费订阅验天气字段 |
| 上线期 | 按 5 张真实照片做一次对比，定 qwen-vl-plus 或豆包 Vision |

**因此 T2 从"阶段二前必须定"降级为"联调前定"，不阻塞架构。**

### 3.3 关于 T3 的结论

选 Docker 单容器后，部署平台可有三种，代码完全一致：

| 平台 | 适用 | 代价 |
|---|---|---|
| 一台 1核1G VPS + Docker | 已有服务器 | 要自己配 HTTPS（需域名 + 备案） |
| 云函数/容器服务（腾讯云 CloudBase、阿里云 FC） | 无服务器 | 平台默认域名自带 HTTPS，**免备案** |
| 内网穿透（frp/cpolar） | 临时试用 | 手机 4G 访问不稳，不推荐长期 |

**关键约束**：手机浏览器调用定位 API 必须 HTTPS。所以"免备案"这条会显著影响选择——云平台默认域名是最省事的路。

> T3 建议：**先用云平台默认域名跑通，不绑自定义域名**。20 人规模，不值得为域名和备案花时间。

### 3.4 T1 身份方案

| 项 | 内容 |
|---|---|
| 方案 | 邀请链接 `?i=<invite>` → 首次访问前端生成 UUID 存 localStorage → `POST /api/session` 建用户 |
| 为什么 | 20 人以内，目的是"区分用户"而不是"认证用户"；邀请码兼做入口门槛，防止链接外流后陌生人使用 |
| 放弃了什么 | 不做密码、不做短信、不做微信登录。**清缓存或换设备＝新用户，画像要重填**（约 1 分钟） |
| 风险 | 有人清缓存后会生成重复用户，画像数据分裂。可接受，不做合并 |

---

## 4. 模块边界与依赖方向

### 4.1 包结构

```
pnpm workspace
├─ apps/web        Vue SPA
├─ apps/api        Fastify 服务（含 Agent 编排）
├─ packages/domain 纯函数内核（决策树 / 保暖分 / 搭配组合），前后端共用
├─ packages/shared 前后端共用类型与常量、zod schema
└─ packages/data   静态数据（JSON）+ 校验脚本
```

### 4.2 依赖方向（单向，禁止反向）

```
                     ┌──→ packages/shared
                     │
apps/web  ──→ packages/domain ──→ packages/data ──→ packages/shared
                     │
apps/api  ──→ packages/domain
    └──────→ packages/shared
```

**`packages/domain` 为什么独立**：Agent 的 `compose_outfits` 工具跑在服务端，必须调用同一份规则代码。如果 domain 留在 `apps/web`，后端就得复制一份实现——两份必然漂移，而这正是 PRD V9 那类静默错误最喜欢藏的地方。

**禁止**：

- `packages/shared` 依赖任何 app
- `apps/web` 依赖 `apps/api` 的源码（只能通过 HTTP）
- `domain/*` 依赖 `apps/web` 的其他目录
- 任何地方依赖 `packages/data` 里的 JSON 的具体形状而不经过 `shared` 的类型

### 4.3 前端内部分层

| 层 | 目录 | 允许依赖 | 禁止 |
|---|---|---|---|
| domain | `packages/domain/src/{dish,warmth,outfit}` | `packages/shared`、`packages/data` | Vue、Fastify、网络、localStorage、`Date.now`、`Math.random` |
| 应用编排 | `apps/web/src/features/*` | domain、api、本地存储 | 直接操作 DOM |
| 视图 | `apps/web/src/components`、`pages` | features、components | 直接调用 domain（必须经 features） |
| 接口 | `apps/web/src/api` | 无 | 依赖 domain |

**依赖方向：components → features → domain，永不反向。** 用 `dependency-cruiser` 在 CI 里判定，规则写进 `.dependency-cruiser.js`。

---

## 5. 核心流程

### 5.1 菜品决策（纯前端，无网络）

```
进入 → 读本地画像（忌口）
     → pruneTree(tree, dietTags)          域函数
     → 逐组选图（每组 2 图，第 4 组后给分岔）
     → 第 5–6 组：pickCandidates(cluster, history)  域函数
     → 结果页（主推 1 + 备选 2）
     → 记录选择到本地 RecommendLog
```

**无任何网络请求。** 断网也能用，这是 ADR-1/ADR-6 的直接收益。

### 5.2 穿搭推荐

```
进入 → 读画像（本地缓存，缺失则 GET /api/profile）
     → GET /api/weather?city=          （服务端缓存 30 分钟）
     → 若用户选择体检：POST /api/check  （见 5.3）
     → buildOutfit(input)               域函数，<10ms
     → 结果页（2–3 套，分层展示）
     → 记录到本地 RecommendLog
```

`buildOutfit` 的输入是纯数据：`{ T_out, T_in, commute, coldTolerance, weather, history, now }`。没有网络回调、没有 Promise。

### 5.3 体检（唯一的照片路径）

```
前端：<input type=file accept="image/*">
     → createImageBitmap 处理 EXIF 方向
     → OffscreenCanvas 压到长边 1024px，JPEG 0.8
     → multipart POST /api/check

后端：multer memoryStorage（上限 6MB）
     → sharp 兜底转码（HEIC → JPEG）
     → VisionProvider.detectOutfit(buffer)
     → 映射到分值表，算 innerWarmth / outerWarmth
     → 按模式给两条结论
     → 返回 JSON，buffer 释放

前端：结果页顶部展示两条结论
```

**照片全程不落盘**（ADR-4）。

### 5.4 失败降级链

| 失败点 | 降级 |
|---|---|
| 天气接口超时/额度用尽 | 让用户手选温度档，继续出结果（PRD §6.3） |
| 定位被拒 | 手选城市，记进画像 |
| 视觉模型超时/失败 | 只给天气推荐，提示"没看清你的穿着"（PRD §6.7.3） |
| 画像接口失败 | 用本地缓存；本地也没有则走默认值（办公室"正常"、通勤"步行"） |
| 图片过大 | 前端已压到 1024px；后端仍超 6MB 则拒绝并提示重拍 |

---

## 6. API 契约

只有 5 个接口，全部 JSON（除 multipart）。

| 方法 | 路径 | 请求 | 响应 | 缓存 |
|---|---|---|---|---|
| POST | `/api/session` | `{invite}` | `{userId}` | 无 |
| GET | `/api/profile` | — | `UserProfile` | 无 |
| PUT | `/api/profile` | `UserProfile`（部分字段） | `{ok}` | 无 |
| GET | `/api/weather` | `?city=` | `WeatherSnapshot` | 服务端 30 分钟 |
| POST | `/api/check` | `multipart: image` | `CheckResponse` | 无 |
| POST | `/api/agent` | `{text, context, history}` | `AgentReply` | 无 |

`/api/agent` 是**可选旁路**：调用方必须先准备好纯规则路径，agent 只负责补上"跳过哪几层""场景是什么"这类信息。接口失败时前端不重试，直接走原路径。

### 6.1 约定

| 项 | 规则 |
|---|---|
| 认证 | 无。`userId` 由请求头 `X-User-Id` 携带；服务端只做存在性校验，不做权限 |
| 错误格式 | `{error: {code, message}}`，code 为常量枚举 |
| 时间 | 全部 ISO 8601 带时区；服务端不猜用户时区，前端传 `date` |
| 版本 | 不加 `/v1`。前后端同仓同版本发布，无兼容需求 |
| 限流 | 按 IP 每分钟 60 次，超限 429。防的是误操作和爬虫，不是攻击 |

---

## 7. 目录结构与命名规范

### 7.1 目录

```
/
├─ apps/
│  ├─ web/
│  │  ├─ src/
│  │  │  ├─ domain/
│  │  │  │  ├─ dish/
│  │  │  │  │  ├─ prune.ts
│  │  │  │  │  ├─ traverse.ts
│  │  │  │  │  ├─ candidates.ts
│  │  │  │  │  └─ *.test.ts
│  │  │  │  ├─ warmth/
│  │  │  │  │  ├─ score.ts
│  │  │  │  │  ├─ mode.ts
│  │  │  │  │  ├─ target.ts
│  │  │  │  │  └─ *.test.ts
│  │  │  │  └─ outfit/
│  │  │  │     ├─ hard-rules.ts
│  │  │  │     ├─ soft-rules.ts
│  │  │  │     ├─ substitute.ts
│  │  │  │     ├─ compose.ts
│  │  │  │     └─ *.test.ts
│  │  │  ├─ features/
│  │  │  │  ├─ dish-flow/
│  │  │  │  ├─ outfit-flow/
│  │  │  │  └─ check/
│  │  │  ├─ components/
│  │  │  ├─ pages/
│  │  │  ├─ api/
│  │  │  └─ main.ts
│  │  └─ public/img/
│  └─ api/
│     └─ src/
│        ├─ routes/
│        ├─ agent/
│        │  ├─ loop.ts        # 调用循环 + 次数护栏
│        │  ├─ tools/         # 5 个 tool 的实现
│        │  ├─ prompts/
│        │  ├─ schema.ts      # intent / tool args 的 zod
│        │  └─ trace.ts       # 会话 trace 记录
│        ├─ providers/
│        │  ├─ weather/
│        │  ├─ vision/
│        │  └─ llm/           # LLM 适配层（与 vision 分开）
│        ├─ db/
│        └─ index.ts
├─ packages/
│  ├─ shared/src/
│  └─ data/src/
├─ docs/
└─ docker/
```

### 7.2 命名规范（可机器判定）

| 对象 | 规则 | 例子 | 判定方式 |
|---|---|---|---|
| 文件 | kebab-case | `hard-rules.ts` | ESLint `unicorn/filename-case` |
| Vue 组件 | PascalCase.vue | `DishCard.vue` | 同上 |
| 测试 | `*.test.ts`，与被测文件同目录 | `score.test.ts` | Vitest include |
| 函数 | camelCase，动词开头 | `computeInnerWarmth` | ESLint `camelcase` |
| 类型/接口 | PascalCase，无 `I` 前缀 | `WeatherSnapshot` | `@typescript-eslint/naming-convention` |
| 常量 | UPPER_SNAKE | `WARMTH_BANDS` | 同上 |
| 域内枚举值 | 中文常量 | `'冬季' \| '单层' \| '夏季'` | 类型字面量 |

### 7.3 三条硬规矩

| 编号 | 规矩 | 理由 | 判定 |
|---|---|---|---|
| N1 | 业务代码禁止 `default export`（Vue SFC 除外） | 改名时引用自动更新，且能全文搜索到定义处 | ESLint `import/no-default-export`，override 到 `**/*.vue` |
| N2 | `src/domain/**` 禁止 import 框架与副作用 | ADR-2 | ESLint + dependency-cruiser |
| N3 | 跨包引用必须走 `@app/shared` 之类别名，禁止 `../../` 跨出包 | 防止隐式耦合 | ESLint `no-restricted-imports` + `import/no-relative-packages` |

---

## 8. 数据存储

详细字段留 `02-data-model.md`，此处只定边界。

### 8.1 服务端（SQLite 单文件）

| 表 | 用途 | 生命周期 |
|---|---|---|
| `user` | userId、邀请码来源、创建时间 | 永久 |
| `profile` | 城市、通勤方式、怕冷怕热、常穿场合、办公室冷热、忌口 | 永久，可删 |
| `weather_cache` | (city, date) → 快照 + 抓取时间 | 30 分钟后失效，定期清理 |

**只有这三张表。** 照片、体检结果、推荐记录都不入库。

### 8.2 客户端（localStorage）

| 键 | 内容 | 丢失影响 |
|---|---|---|
| `uid` | userId | 变成新用户，画像重填 |
| `profile.cache` | 画像副本 | 下次读接口 |
| `recommend.log` | 最近 14 天的推荐记录（菜品 id、套 id、日期） | 轮换降权失效，可能出现重复推荐 |
| `dish.progress` | 当前流程进度（可选） | 从头再来 |

**为什么历史放本地**：见 ADR-7。

### 8.3 静态数据（打包进前端）

| 数据 | 位置 | 大小预算 |
|---|---|---|
| 决策树 + 菜品池 | `packages/data/src/dishes.json` | < 15KB |
| 搭配模板 72 套 | `packages/data/src/outfits.json` | < 15KB |
| 抽象单品池 | `packages/data/src/items.json` | < 3KB |

数据文件的 schema 由 `packages/data` 里的 zod 校验脚本在构建时检查，**格式不合法直接构建失败**。

---

## 9. 性能预算

| 指标 | 预算 | 如何达成 |
|---|---|---|
| 首屏 JS（gzip） | < 120KB | Vue 3 运行时 ~34KB + 业务代码；不引入 UI 库 |
| 首屏 LCP（4G） | < 2s | 首屏只加载第 1 组的 2 张图 |
| 菜品单图 | < 150KB，1000×1000 WebP | 构建时批处理 |
| 首组图可见 | < 1.5s | 预加载第 2 组；图片 `fetchpriority=high` |
| 搭配计算 | < 10ms | 纯函数，无 IO |
| 体检 P95 | < 5s | 前端压缩省 1–2s；模型 3–4s；超时 8s 熔断降级 |
| 图片缓存 | 一年 | 内容 hash 文件名 + `immutable` |

**体积红线**：打包后主 chunk 超过 150KB gzip 就停下来查，不要靠"反正够快"糊过去。

---

## 10. 安全与隐私落地

| 要求（来自 PRD §9） | 架构层怎么保证 |
|---|---|
| API key 不暴露前端 | 天气与视觉 key 只在服务端环境变量，前端无任何 key |
| 照片不落盘 | ADR-4 四条落地手段 + CI 检查 |
| 照片不外传 | 只发给一个 VisionProvider，不接第三方分析服务 |
| 可删除全部数据 | `DELETE /api/profile` 删用户与其画像；前端清 localStorage |
| 不采集人脸 | 体检 prompt 明确只输出衣物类别，且不存原图，无二次使用可能 |
| 无登录但有隔离 | `X-User-Id` 只做数据归属，**不做鉴权**——知道别人 userId 就能读别人画像。20 人自用可接受，写进已知限制 |

**已知限制（必须写进 README）**：没有鉴权。这套系统的安全边界是"URL 不外传"，不是技术手段。

---

## 11. 可观测性

| 项 | 方案 | 理由 |
|---|---|---|
| 日志 | pino，JSON 行 | 便于 grep 和后续接采集 |
| 请求日志 | 方法、路径、状态码、耗时、userId、`content-length` | **不记 body**（ADR-4） |
| 错误 | 统一错误处理器，输出 `code` + 栈（仅服务端） | 前端只收 `code` 与中文提示 |
| 指标 | 暂不接入 Prometheus | 20 人规模，日志足够 |
| 前端错误 | 不上报 Sentry，写 console + 一次 `POST /api/log/client-error` | 自建一张小表比接第三方省事 |

**刻意不做**：链路追踪、APM、分布式指标。这个规模用不上，做了是负债。

---

## 12. 成本估算

| 项 | 量 | 单价 | 月成本 |
|---|---|---|---|
| 服务器 | 1 台 1核1G 或云函数免费额度 | — | ¥0–15 |
| 天气 | 20 人 × 2 次/天 × 30 = 1200 次 | 免费额度内 | ¥0 |
| 视觉（体检） | 假设每天 5 次 × 30 = 150 次 | qwen-vl-plus 约 ¥0.01/次 | ¥1.5 |
| 菜品图生成 | 一次性 40 张 | — | 一次性 ¥30–60 |
| 域名 | 不绑 | — | ¥0 |
| **合计** | | | **< ¥20/月 + 一次性图片费** |

---

## 13. 技术风险与技术债

| ID | 风险 | 影响 | 处置 |
|---|---|---|---|
| A1 | 视觉模型对"中间厚度"判不准（薄针织 vs 厚毛衣） | 体检结论偏 | 结论给区间不给精确分；识别失败降级；上线前 5 张图对比测试 |
| A2 | 单进程托管图片，用户分散时慢 | 首屏超预算 | 图片 immutable 缓存 + 压缩；预留切 CDN 的口子（路径不变） |
| A3 | 无鉴权，userId 泄露即数据泄露 | 低（20 人） | 写进 README 的已知限制；不提供"列出所有用户"的接口 |
| A4 | 静态数据打包含在 JS 里，改一道菜要发版 | 迭代慢 | 规模小时可接受；超过每周改一次就迁到 `/api/data` 接口 |
| A5 | SQLite 单文件损坏 | 画像全丢 | 每日定时 `cp` 到备份目录，保留 7 份 |
| A6 | 前端 bundle 膨胀 | 首屏慢 | CI 里加体积检查，超 150KB 失败 |

**主动接受的技术债**：

| 债 | 为什么现在不还 |
|---|---|
| 无鉴权 | 20 人以内，加鉴权的复杂度远超收益 |
| 无服务端规则热更新 | 规则还在变，但改规则的频率低于发版频率 |
| 无 CDN | 图片总量 6MB 以内，单进程够用 |
| 无数据库迁移框架 | 三张表，改结构直接改 SQL + 手动迁移 |

---

## 14. 待你确认的选型

以下每条都可以单独否掉，否掉后架构的其余部分不受影响（因为都隔离在适配层或单点文件里）。

| ID | 选型 | 否掉的代价 | 是否阻塞编码 |
|---|---|---|---|
| S1 | Vue 3 而非 React | 重写 UI 层，domain 层不动 | 是 → **已确认 Vue** |
| S2 | Fastify 而非 Express | 重写路由层，约 200 行 | 是 |
| S3 | SQLite 而非 Postgres | 换驱动 + 改连接层 | 是 |
| S4 | 规则引擎在前端（ADR-1） | domain 下沉后端，多一轮网络，架构大改 | **是，最重要** |
| S5 | 单容器托管静态（ADR-5） | 拆成两家服务，加 CORS | 否（可后置） |
| S6 | 用云平台默认域名免备案 | 绑域名就要备案 | 否 |
| S7 | Agent 作增强层而非核心（ADR-8） | 若改为"LLM 决定一切"，G1/G2 失守，整套规则引擎作废 | **是** |
| S8 | 文本模型用便宜档（qwen-turbo / deepseek-chat） | 换贵模型不影响架构，成本 ×10 | 否 |

**S4 是唯一会改架构的。** 其余都是一层或一个文件的事。

---

## 15. 下一步

1. 你审这份架构，重点看 ADR-1、ADR-4、§4.2 依赖方向
2. 我写 `02-data-model.md`：三张表 + 三个 JSON 的字段级定义、类型、可空性、索引
3. 数据模型冻结后，才进 SPEC 与编码

> 架构未过闸门前不要写业务代码。**尤其不要先写 domain 层**——一旦写在组件里，ADR-2 就废了，而它是整个可测试性的地基。

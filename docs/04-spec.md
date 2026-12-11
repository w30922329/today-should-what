# SPEC · 总纲与后端

| 项 | 值 |
|---|---|
| 版本 | v0.1-draft |
| 状态 | 待逐行审查 |
| 上游 | `02-architecture.md` v0.1、`02-data-model.md` v0.1、`03-agent-design.md` v0.1 |
| 拆分 | 本文 = 总纲 + 后端；`04-spec-domain.md` = 域函数 |

> SPEC 的门禁标准：**两名开发者照着实现，应得到同样的行为。**
> 凡是"看着办"的地方，都算没写清。

---

## 1. 范围

| 模块 | 本文覆盖 | 不在本文 |
|---|---|---|
| 域函数（`packages/domain`） | 只给索引 | 见 `04-spec-domain.md` |
| 后端路由与 Provider | ✅ 完整 | — |
| Agent 循环实现 | ✅ 完整（设计见 `03`） | — |
| 前端页面与交互 | 只给契约与流程 | 留到原型阶段（阶段三） |
| 静态数据内容 | 只给校验要求 | 由 `02-data-model.md` §7 约束 |

**前端 SPEC 后置的理由**：UI 还要在原型阶段调，现在写详细只会返工。但**前后端的接口契约现在必须冻结**，否则两边并行开发必然对不上。

---

## 2. 通用约定

### 2.1 环境与配置

| 变量 | 必需 | 默认 | 说明 |
|---|---|---|---|
| `PORT` | 否 | `3000` | |
| `DB_PATH` | 否 | `./data/app.db` | SQLite 文件路径 |
| `WEATHER_KEY` | 否 | — | 缺失则 `/api/weather` 返回 503 |
| `VISION_KEY` | 否 | — | 缺失则 `/api/check` 返回 503 |
| `LLM_KEY` | 否 | — | 缺失则 `/api/agent` 返回 503 |
| `LLM_BASE_URL` | 否 | 供应商默认 | 便于换供应商 |
| `LLM_MODEL` | 否 | `qwen-turbo` | |
| `AGENT_ENABLED` | 否 | `true` | 关掉后前端隐藏输入框 |
| `NODE_ENV` | 是 | — | 生产环境关闭详细错误栈 |

**启动即校验**：三个 key 任一缺失只打 `warn`，不阻止启动——缺哪个就只关掉对应能力，其余功能必须可用（PRD G6）。

### 2.2 错误模型

```ts
interface ApiError {
  error: {
    code: ErrorCode       // 见 data-model §2.4
    message: string       // 中文，可直接展示给用户
    detail?: unknown      // 仅 NODE_ENV !== 'production' 时返回
  }
}
```

| 场景 | HTTP | code |
|---|---|---|
| 参数不合法（zod 失败） | 400 | `BAD_REQUEST` |
| `X-User-Id` 缺失或不存在 | 401 | `UNKNOWN_USER` |
| 限流 | 429 | `RATE_LIMITED` |
| 上游超时 | 504 | `UPSTREAM_TIMEOUT` |
| 上游返回错误 | 502 | `UPSTREAM_FAILED` |
| 图片无法解码 | 400 | `IMAGE_INVALID` |
| 图片超 6MB | 413 | `IMAGE_TOO_LARGE` |
| 能力未配置（key 缺失） | 503 | `INTERNAL` + `message` 说明 |
| 未捕获异常 | 500 | `INTERNAL` |

**规则**：`message` 必须是能直接给用户看的中文，不带英文字段名、不带栈。

### 2.3 时间与时区

| 规则 | 说明 |
|---|---|
| 服务端不猜用户时区 | `date` 一律由前端按本地时间给出，格式 `YYYY-MM-DD` |
| 存储 | ISO 8601 带时区（`2026-11-28T16:18:08+08:00`） |
| 天气缓存键 | `(city, date)`，`date` 用前端给的本地日期 |

### 2.4 幂等与并发

| 接口 | 幂等 | 说明 |
|---|---|---|
| `POST /api/session` | 是 | 同 `userId` 重复调用返回同一条，不新建 |
| `GET /api/profile` | 是 | |
| `PUT /api/profile` | 是 | 全量覆盖语义；并发下**后写胜出**，不做版本号 |
| `GET /api/weather` | 是 | 命中缓存返回同一份 |
| `POST /api/check` | **否** | 同一图两次调用会调两次模型、算两次钱。**不做去重** |
| `POST /api/agent` | **否** | LLM 非确定性。**客户端不得重试** |

**客户端重试策略**（写进前端 SPEC）：

| 接口 | 可重试 | 次数 |
|---|---|---|
| `/api/weather` | 是 | 1 次，间隔 500ms |
| `/api/check` | 否 | 失败即降级 |
| `/api/agent` | 否 | 失败即走纯规则 |
| `/api/profile` | 是 | 2 次，指数退避 |

---

## 3. 后端 SPEC

### 3.1 目录与职责

```
apps/api/src/
├─ index.ts            启动、注册插件、静态托管
├─ config.ts           环境变量读取与校验
├─ errors.ts           ApiError 构造与统一错误处理
├─ logger.ts           pino 实例
├─ db/
│  ├─ index.ts         打开 SQLite、PRAGMA、迁移
│  ├─ migrations/      001-init.sql ...
│  └─ mappers.ts       snake_case ↔ camelCase（唯一映射处）
├─ routes/
│  ├─ session.ts
│  ├─ profile.ts
│  ├─ weather.ts
│  ├─ check.ts
│  └─ agent.ts
├─ providers/
│  ├─ weather/         index.ts(接口) + qweather.ts + mock.ts
│  ├─ vision/          index.ts + qwen-vl.ts + mock.ts
│  └─ llm/             index.ts + openai-compat.ts + mock.ts
└─ agent/
   ├─ loop.ts          §3.5
   ├─ tools/           5 个工具实现
   ├─ prompts/
   ├─ schema.ts        工具参数与 intent 的 zod
   └─ trace.ts
```

### 3.2 路由详细

#### `POST /api/session`

| 项 | 内容 |
|---|---|
| 请求 | `{ userId: string(1..64), invite?: string }` |
| 响应 | `{ userId }` |
| 语义 | `userId` 由前端生成并首次上报。已存在则更新 `last_seen_at`，**不覆盖 `invite_code`** |
| 错误 | 400 参数不合法 |
| 超时 | 1s |

> **注意**：`userId` 由前端给，服务端不生成。这样"清缓存 = 新用户"是可预期的行为，而不是服务端状态丢失。

#### `GET /api/profile`

| 项 | 内容 |
|---|---|
| 请求头 | `X-User-Id`（必需） |
| 响应 | `UserProfile` |
| 行为 | 用户不存在 → 401 `UNKNOWN_USER`；存在但无 profile 行 → 用 §2.1 默认值创建后返回 |
| 超时 | 1s |

#### `PUT /api/profile`

| 项 | 内容 |
|---|---|
| 请求 | `Partial<UserProfile>`，只允许白名单字段 |
| 响应 | `{ ok: true }` |
| 校验 | `indoorTemp ∈ [16,28]`；`dietTags ⊆ DietTag`；枚举值合法 |
| 语义 | 部分更新（merge），不是替换。`undefined` 字段不动 |
| 副作用 | 更新 `updated_at` |
| 错误 | 400 校验失败；401 用户不存在 |

**`indoorTemp` 与 `officeTemp` 的一致性规则（实现者必读）**：

| 场景 | 行为 |
|---|---|
| 只传 `officeTemp` | 同时按映射写入 `indoorTemp`（偏冷18 / 正常21 / 偏热25） |
| 只传 `indoorTemp` | 不动 `officeTemp` |
| 两个都传 | 以 `indoorTemp` 为准，`officeTemp` 照写 |
| 都不传 | 不动 |

#### `GET /api/weather`

| 项 | 内容 |
|---|---|
| 请求 | `?city=<名称>&date=YYYY-MM-DD`，`X-User-Id` 必需 |
| 响应 | `WeatherSnapshot` |
| 缓存 | `(city, date)` 命中且 `now − fetched_at < 30min` → 直接返回，不打上游 |
| 归一化 | `上海` / `上海市` / `上海 浦东` → `上海`（去后缀、取第一段） |
| 错误 | 504 上游超时；502 上游错误；503 未配置 key |
| 超时 | 上游 4s；整体 5s |

**缓存一致性**：并发同时打同一个 `(city,date)` 时，允许重复抓取（不做 single-flight）。20 人规模，多抓一次的成本远低于加锁的复杂度。

#### `POST /api/check`

| 项 | 内容 |
|---|---|
| 请求 | `multipart/form-data`，字段名 `image`，单文件，≤6MB |
| 请求头 | `X-User-Id` 必需 |
| 响应 | `CheckResponse` |
| 处理 | ① 内存收文件 ② `sharp` 解码失败 → `IMAGE_INVALID` ③ 转 JPEG ≤1280px ④ 调 vision ⑤ 映射到分值 ⑥ 返回 |
| 副作用 | **无持久化**（ADR-4） |
| 超时 | 整体 10s；上游 8s |
| 并发 | 单用户同时 1 个请求（前端保证）；服务端不限 |

**禁止清单**（CI 检查）：

- 不得写临时文件
- 不得在日志里输出请求体
- 不得把 buffer 存入任何变量超出请求生命周期

#### `POST /api/agent`

| 项 | 内容 |
|---|---|
| 请求 | `AgentRequest`（见 data-model §6.5） |
| 请求头 | `X-User-Id` 必需 |
| 响应 | `AgentReply` |
| 超时 | 整体 12s（3 次 LLM × 3s + 工具） |
| 并发 | 单用户同时 1 个 |
| 失败语义 | **任何失败都返回 200 + `kind:'degraded'`**，不用 5xx。理由：调用方本来就准备走降级，5xx 会触发前端的通用错误 UI，反而干扰 |

> 这一条容易写错。`/api/agent` 的失败是**业务正常态**，不是异常态。

### 3.3 Provider 策略

三个 Provider 统一的失败处理：

```ts
interface ProviderPolicy {
  timeoutMs: number
  retries: number          // 仅对幂等请求重试
  retryDelayMs: number
}
```

| Provider | timeout | retries | 备注 |
|---|---|---|---|
| weather | 4000 | 1（同请求重试） | 幂等，可安全重试 |
| vision | 8000 | **0** | 非幂等且贵，不重试 |
| llm | 3000 | **0** | 非幂等，不重试；超时即降级 |

**熔断**：不做。20 人规模，连续失败的次数太少，熔断器本身会成为 bug 来源。失败就直接降级，这是更简单的"熔断"。

**Mock 模式**：`WEATHER_KEY`/`VISION_KEY`/`LLM_KEY` 缺失时自动切到 mock provider，返回固定数据。开发期完全不需要真实 key。

### 3.4 DB 层

| 规则 | 说明 |
|---|---|
| 连接 | 单例 `better-sqlite3`，`PRAGMA journal_mode=WAL` |
| 迁移 | 启动时读 `PRAGMA user_version`，顺序执行 `migrations/*.sql`，每执行一个更新 `user_version` |
| 备份 | 迁移前 `cp app.db app.db.bak-<timestamp>` |
| 映射 | snake_case ↔ camelCase **只在 `mappers.ts`**，路由层不碰列名 |
| 事务 | `PUT /profile` 单条 UPDATE，不需要事务 |

### 3.5 Agent 循环（实现级）

设计见 `03-agent-design.md` §4，此处只补实现细节。

```ts
// agent/loop.ts
const MAX_LLM_CALLS = 3
const MAX_TOOL_CALLS = 8
const LLM_TIMEOUT = 3000

async function runAgent(req: AgentRequest, ctx: AgentCtx): Promise<AgentReply>
```

| 规则 | 实现 |
|---|---|
| LLM 调用计数 | 每次进入循环体 +1，等于上限时退出并 `degraded` |
| 工具调用计数 | 每次执行工具 +1，超 8 直接 `degraded` |
| 参数校验失败 | `trace.reject`，`continue`，**不消耗 tool 计数** |
| 工具抛错 | 捕获，以 `{error: code}` 作为工具结果回灌给模型，允许它换一个工具 |
| 消息裁剪 | 每次调 LLM 前，若历史 token > 2800，从最早的工具结果开始丢 |
| O2 守卫 | 答复生成后执行 `assertNoFabricatedIds(reply, trace)` |

**`assertNoFabricatedIds` 定义**：

```ts
function assertNoFabricatedIds(text: string, trace: AgentTrace): boolean
// 1. 从 text 中提取所有出现的 菜品 id（d\d{3}）与模板 id（T\d-.*-\d{2}）
// 2. 与 trace 中所有 tool 结果的 id 集合求差
// 3. 差集非空 → false（判定编造）
// 4. 提取不到任何 id → true（纯文本答复，不算编造）
```

> 第 4 条很重要：大部分答复是"这套挺合适"这种不含 id 的话，不能因此判失败。

### 3.6 日志

| 字段 | 内容 |
|---|---|
| `req.id` | UUID，请求内唯一，随响应头 `X-Request-Id` 返回 |
| `method` / `url` / `status` / `ms` | 标准 |
| `uid` | `X-User-Id`，**脱敏只留前 8 位** |
| `content-length` | 只记长度，**不记 body** |
| `err.code` | 错误码，不记栈（生产） |

---

## 4. 前端契约（简版）

详细留原型阶段，此处只锁三件事。

### 4.1 启动顺序

```
1. 读 localStorage: tsw:uid → 无则生成 UUID 并 POST /api/session
2. 读 tsw:schema → 与当前版本不符则清空 tsw:* 重来
3. 尝试 GET /api/profile（3s 超时）→ 成功则写 tsw:profile；失败用本地副本；都没有用默认值
4. 渲染首页（此时两个模块都可点，不阻塞）
```

**首页不等网络**。画像和天气都是进入模块后才需要。

### 4.2 两个模块的进入条件

| 模块 | 进入前必须有 | 缺了怎么办 |
|---|---|---|
| 吃什么 | 忌口（画像） | 本地副本；无则空数组（不阻塞） |
| 穿什么 | 城市 + 室内温度 | 弹城市选择；室内温度用默认 21 |

### 4.3 降级必须无感

| 场景 | 用户看到 |
|---|---|
| 无 LLM | 没有输入框，只有点图 |
| LLM 失败 | 同上，无错误提示 |
| 天气失败 | "选个温度范围"选择器，其余照常 |
| 体检失败 | 结果页少两条提示 |

**不允许**出现"服务不可用"这类阻断式提示——除了 `/api/profile` 连续失败三次。

---

## 5. 测试与验收

### 5.1 分层测试

| 层 | 工具 | 覆盖要求 |
|---|---|---|
| 域函数 | Vitest | 行覆盖 ≥ 90%，分支 ≥ 85% |
| 路由 | Vitest + fastify.inject | 每个接口的成功 + 每个错误码各 1 例 |
| Provider | 契约测试（同一套用例跑 mock 和真实） | 字段齐全性 |
| 构建期数据校验 | `packages/data/scripts/validate.ts` | 13 条（data-model §7.2）全过 |
| E2E | 手工 | 两条主流程各走一遍，含断网 |

### 5.2 必须有的测试用例（来自 P0）

`04-spec-domain.md` §5 给出 7 个 P0-A 场景作为 fixture，必须全部通过。

### 5.3 验收清单

| 编号 | 检查 | 判定 |
|---|---|---|
| AC-1 | 关掉 `LLM_KEY` 后，两个模块全流程可走通 | 手工 |
| AC-2 | 关掉 `WEATHER_KEY` 后，穿搭走手选温度降级 | 手工 |
| AC-3 | 断网后菜品模块仍可用（数据已打包） | 手工 |
| AC-4 | 上传一张 8MB 图片 → `IMAGE_TOO_LARGE`，无残留文件 | 手工 + `ls /tmp` |
| AC-5 | 体检后检查磁盘与日志，无照片痕迹 | 手工 |
| AC-6 | 72 套模板构建校验全过 | CI |
| AC-7 | 首屏 gzip < 150KB | CI |

---

## 6. 索引

| 主题 | 位置 |
|---|---|
| 域函数完整定义 | `04-spec-domain.md` |
| Agent 设计与面试要点 | `03-agent-design.md` |
| 数据模型与校验清单 | `02-data-model.md` |
| 架构决策 | `02-architecture.md` §2 |
| 需求与约束 | `01-prd.md` |

### 6.1 实现顺序（不要并行）

| 步 | 内容 | 出口 |
|---|---|---|
| 1 | `packages/shared` 类型 + 枚举 | 编译通过 |
| 2 | `packages/data` 样例数据（各 2 条）+ 校验脚本 | 校验脚本可跑 |
| 3 | `packages/domain` 保暖模块 + 测试 | P0 的 7 场景全绿 |
| 4 | `packages/domain` 搭配组合 + 测试 | 规则测试全绿 |
| 5 | `packages/domain` 菜品树 + 测试 | 剪枝与排序测试全绿 |
| 6 | 补齐真实数据（120 道菜 / 72 套） | 构建校验全过 |
| 7 | `apps/api` 路由 + mock provider | AC-1/AC-2 通过 |
| 8 | Agent 循环 + trace | 降级链可复现 |
| 9 | `apps/web` 页面 | 手工走通 |
| 10 | 接真实 provider | 端到端 |

> **第 3 步是先写保暖模块，不是先写页面。** 因为它的错会让整套推荐作废，而且它能在没有 UI、没有网络的情况下完整验证。

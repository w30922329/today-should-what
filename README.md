# 今天吃什么 / 今天穿什么

一个小型智能体项目：用 4–6 组图片判断你今天想吃什么；按当地天气 + 室内温度给出不会乱搭的穿搭建议。

## 为什么它算智能体

Agent 负责**听懂**和**安排**，规则负责**判定**。它没有裁定权 —— 只能产出 `intent` 和工具调用参数，最终结果必须由确定性规则算出。

- 四个工具：`get_weather` / `query_dishes` / `compose_outfits` / `recall_memory`
- 单次会话 LLM 调用 ≤ 3 次，超时 3s 即降级
- LLM 挂掉后退回纯点图路径，**功能不降级**
- 工具参数全部过 schema 校验；答复里出现的菜品/模板 id 必须来自工具返回（O2 守卫）

详见 [docs/03-agent-design.md](docs/03-agent-design.md)。

## 快速开始

```bash
pnpm install
pnpm test          # 147 个用例
pnpm dev:api       # 后端 :3000（无 key 自动走 mock）
pnpm dev:web       # 前端 :5173，/api 自动代理
```

生产形态是**单容器**（一个进程同时托管前端与接口）：

```bash
pnpm build:web
pnpm start         # 打开 http://localhost:3000 就是完整界面
```

部署到云上 → [docs/05-deploy.md](docs/05-deploy.md)

## 目录

```
docs/                     需求 → 架构 → 数据模型 → SPEC → 部署
  01-prd.md
  01-poc/                 三份验证记录（保暖模型手算、菜品树试走、结构自审）
  02-architecture.md
  02-data-model.md
  03-agent-design.md      工具契约、调用循环、降级链
  04-spec.md
  04-spec-domain.md
  05-deploy.md
packages/
  shared/                 枚举、类型、温度带常量（唯一定义处）
  domain/                 纯函数内核：保暖分 / 决策树 / 搭配组合
  data/                   25 件单品 / 16 簇 96 道菜 / 72 套模板
apps/
  api/                    6 个路由 + provider + agent 循环 + 静态托管
  web/                    Vue 3 单页，四个页面
Dockerfile
.env.example
```

## 当前进度

| 模块 | 状态 |
|---|---|
| 文档（PRD / 架构 / 数据模型 / SPEC / 部署） | ✅ |
| P0-A 保暖模型手算验证 | ✅ 7 场景，发现 7 处结构性缺陷 |
| P0-B 菜品树结构自审 | ✅ L2「肉/菜」证伪，已换层序 |
| `packages/shared` / `domain` / `data` | ✅ 域函数 100% 覆盖关键路径 |
| `apps/api` | ✅ 含邀请码门禁、限流、体检日限额、静态托管 |
| `apps/web` | ✅ 首页（一句话入口）/ 吃什么 / 穿什么 / 设置 / **Agent 结果页 + Trace 面板** |
| 菜品图片 | ⬜ 暂用文字卡片 |
| 真实天气 / 视觉 / LLM | ✅ 三套实现都在，**填 key 才启用** |

**174 个测试全绿，`tsc --noEmit` 无错误，前端 102KB / gzip 40KB。**

## 接上真实模型

```bash
cp .env.example .env
# 填 LLM_KEY / VISION_KEY / WEATHER_KEY
pnpm start
```

**没有 key 时不会返回假数据**：该能力直接关闭，前端隐藏入口，接口返回 503。

```
[info] 已接真实服务 · llm=qwen-turbo vision=qwen-vl-plus weather=...
# 或
[warn] 未配置 LLM_KEY，对应入口对用户隐藏（不会返回假数据）
```

验证当前状态：`curl localhost:3000/api/health`

```json
{ "ok": true, "agent": true, "weather": true, "vision": true, "mock": false }
```

| 能力 | 变量 | 说明 |
|---|---|---|
| 大模型 | `LLM_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | 任何 OpenAI 兼容接口；当前用 `qwen4-max`（同时支持图片） |
| 视觉 | `VISION_KEY` / `VISION_MODEL` | 留空则复用 `DASHSCOPE_API_KEY` |
| 天气 | `WEATHER_PROVIDER` | `wttr`（免 key，无预警）/ `qweather`（需 key，有预警）/ `none` |

天气源两种：

```ini
# 免费，无需注册。缺点：没有气象预警字段，且是社区服务，不适合长期生产
WEATHER_PROVIDER=wttr

# 和风：有预警，但要 key（专属 API Host 同时服务天气与 GeoAPI）
WEATHER_PROVIDER=qweather
WEATHER_KEY=你的key
WEATHER_HOST=https://xxxxxx.re.qweatherapi.com
```

> 没有预警不等于没有保护：`alerts` 为空时只会少一条"极端天气优先"的判定，保暖下界照常生效。

`USE_MOCK=true` 是唯一的假数据开关，只用于跑测试或调界面；开着时首页会挂「演示数据」横幅，不会被误当成真的。

## 部署到 Railway

仓库根目录有 `Dockerfile` 和 `railway.json`，Railway 会自动识别并用 Docker 构建。

**1. 建项目**

New Project → Deploy from GitHub repo → 选本仓库。首次构建约 3–5 分钟。

**2. 配环境变量**（Service → Variables）

| 变量 | 值 | 必须 |
|---|---|---|
| `DASHSCOPE_API_KEY` | 你的百炼 key | 是（否则对话入口隐藏） |
| `WEATHER_PROVIDER` | `wttr` | 是（否则穿什么没天气） |
| `INVITE_CODES` | 随便设一个，如 `tsw-8f3a` | 公开访问时必填 |

**3. 挂卷**（必须，否则每次重新部署数据重置）

Service → 右键 → Volume → 挂到 **`/app/data`**

**4. 开公网域名**

Settings → Networking → Generate Domain，得到 `https://xxx.up.railway.app`。

**5. 发给别人**

```
https://xxx.up.railway.app/?i=tsw-8f3a
```

`?i=` 会把邀请码写进浏览器 localStorage，之后直接访问也行。

> **免费档注意**：应用空闲后会休眠，别人首次访问要等十几秒冷启动。要常驻得用 Hobby（$5/月）。数据卷在两种档位都保留。

## 演示路径

1. **首页输入一句话** → 例如「今天穿什么」
2. 结果页给出**工具产出的卡片**（用户看到的就是这些）
3. 想看 agent 的决策过程，用 `?debug=1` 打开：

```
http://localhost:3000/?debug=1
```

才会出现这条 Trace：

```
[模型]             0ms   tokens 110/25
[get_weather]      1ms   → 北京 体感 3°C 雾霾
[模型]             0ms   tokens 180/40
[compose_outfits]  1ms   → 冬季模式，T6，给出 3 套
[模型]             0ms   tokens 200/20
```

**默认不显示**——工具调用是调试信息，不该摆在用户面前。

Trace 把「先查天气、再组合搭配」这个 agent 的 planning 过程显式化了：规则引擎做不到，也解释不了一个固定的 if-else 为什么需要调两次工具。

## 已知取舍

1. **不做 RAG**：菜品 120 条、模板 72 套，元数据 8KB，全量塞 prompt 比向量检索更准也更便宜。
2. **不让模型生成搭配**：会乱搭、不可测。组合由规则算，agent 只从合法结果里挑。
3. **没有鉴权**：`X-User-Id` 只做数据归属不做权限校验。安全边界是「邀请链接不外传」，不是技术手段。
4. **图片暂缺**：组图与菜品图未生成，界面用文字卡片；`Dish.image` 是可选的，出图后填上即可，不用改代码。

## 关键设计：保暖模型是双层的

单一总分模型（上装+下装+外套+鞋 = 一个数）在冬天必然出错 —— 室外 −2°C 配出来的搭配，进门脱掉外套后仍严重超标。

改成两层：

```
内搭（上装+下装+鞋）  按室内温度配   → 进门脱掉外套后不热
外层                 按室内外温差补  → 出门不冷
```

并且分冬 / 单层 / 夏三种模式 —— 夏天方向是反的（进门加薄外搭，出门脱）。

这个模型在 [docs/01-poc/01-warmth-calibration.md](docs/01-poc/01-warmth-calibration.md) 里用手算了 7 个真实场景验证，7 个里只有 2 个一次通过，据此改出了 v1 分值表。

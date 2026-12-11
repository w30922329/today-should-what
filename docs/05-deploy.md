# 部署

目标：**5 人以内的私有演示**。一个容器，一个端口，一条链接。

---

## 1. 为什么是单容器

前端构建产物由同一个 Node 进程托管（架构 ADR-5）：

- 同源 → 不需要 CORS，不需要配两套域名
- 一个端口 → 防火墙只开一个
- 一个进程 → 日志、备份、重启都只针对一处

代价：静态资源不走 CDN。5 个人用，图片总共几 MB，无所谓。

---

## 2. 本地先跑通

```bash
pnpm install
cp .env.example .env    # 填 key；不填就走 mock
pnpm build:web
pnpm start              # 打开 http://localhost:3000
```

`server.ts` 会自动读 `.env`（容器里用 `-e` 传的优先）。启动日志会说明当前用的是真实服务还是 mock：

```
[info] 已接真实服务 · llm=qwen-turbo vision=qwen-vl-plus weather=https://devapi.qweather.com
```

> 没跑 `pnpm build:web` 时，访问 `/` 会提示「前端还没有构建」。

---

## 3. 构建镜像

```bash
docker build -t today-should-what:1 .
```

---

## 4. 运行

```bash
docker run -d \
  --name tsw \
  --restart unless-stopped \
  -p 3000:3000 \
  -v /srv/tsw/data:/app/data \
  -e INVITE_CODES=demo-a1b2,demo-c3d4,demo-e5f6 \
  -e WEATHER_KEY=你的key \
  -e VISION_KEY=你的key \
  -e LLM_KEY=你的key \
  today-should-what:1
```

三个要点：

| 项 | 为什么 |
|---|---|
| `-v /srv/tsw/data:/app/data` | **必须挂卷**。SQLite 在容器里，不挂卷重启即丢画像 |
| `INVITE_CODES` | **公开部署必填**。不填任何人拿到地址都能用你的 key 花钱 |
| `--restart unless-stopped` | 机器重启后自动拉起 |

验证：

```bash
curl http://127.0.0.1:3000/api/health
# {"ok":true,"agent":true,"weather":false,...}
```

`weather/vision/llm` 为 `false` 表示对应 key 没配，走 mock 或降级——服务本身仍然可用。

---

## 5. 发给朋友

每人一条带邀请码的链接：

```
http://你的IP:3000/?i=demo-a1b2
```

首次打开会把邀请码存进 localStorage，之后直接访问根路径也能进。

**没有邀请码的人会看到「进不去」的提示页**，不会拿到接口能力。

想临时停掉某个人：把他的码从 `INVITE_CODES` 删掉，重启容器。注意——**已建的用户不会被踢下线**（`userId` 已在库里），要彻底断开得删他那一行：

```bash
docker exec -it tsw node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/app/data/app.db');d.prepare('DELETE FROM user WHERE id=?').run('那个uid');"
```

---

## 6. 备份

画像全在一个文件里：

```bash
cp /srv/tsw/data/app.db /srv/tsw/data/app.db.bak-$(date +%F)
```

加个 crontab 每天跑一次，留 7 份就够。

恢复：停容器 → 换文件 → 起容器。

---

## 7. HTTPS（可选，但建议）

手机浏览器对 `http://` 限制越来越多（定位、部分 API）。本项目**不依赖定位**（城市是填的），所以 HTTP 能用。

要域名 + HTTPS，最省事的两种：

| 方式 | 做法 |
|---|---|
| Caddy 反代 | 装 Caddy，三行配置自动申请 Let's Encrypt 证书 |
| 云厂商负载均衡 | 托管证书，回源到 3000 |

**注意**：国内服务器绑定域名需要备案。不想备案就用**平台默认域名**（云函数/容器服务的默认地址自带 HTTPS），或者干脆用 IP + HTTP。

---

## 8. 成本

| 项 | 量 | 月成本 |
|---|---|---|
| 云服务器 1核1G | 常驻 | ¥15–30 |
| 天气 API | 20 人 × 2 次/天 | 免费额度内 |
| 视觉（体检） | 上限 `CHECK_DAILY_CAP` × 5 人 | 取决于上限，¥5–20 |
| 文本（agent） | 单次会话 ≤3 次调用 | ¥5 以内 |
| **合计** | | **约 ¥30–50** |

护栏都在环境变量里：

- `RATE_LIMIT_PER_MIN` —— 防误触和爬虫
- `CHECK_DAILY_CAP` —— 这个是**按次计费**的，最该卡死
- `AGENT_ENABLED=false` —— 一键关掉 agent，只留纯规则路径

---

## 9. 已知限制（面试时应该主动说）

| 限制 | 说明 |
|---|---|
| 没有账号体系 | `X-User-Id` 只做数据归属，不做鉴权。知道别人的 uid 就能读别人的画像。边界是「链接不外传」，不是技术手段 |
| 单进程内存限流 | 重启后计数清零；多实例部署会失效 |
| SQLite 单文件 | 并发写能力弱。5 人够用，不适合再多 |
| 前端产物在镜像里 | 改前端要重新构建镜像 |
| 无 CDN | 静态资源走同一个进程 |

这些在 20 人以内的私有 demo 里都不是问题，但要讲清楚**为什么暂时接受它们**。

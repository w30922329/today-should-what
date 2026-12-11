# 单容器：一个 Node 进程同时托管前端与接口（架构 ADR-5）
#
# 镜像用 Node 24：node:sqlite 在 22 上需要 --experimental-sqlite，
# 24 起可直接 import，和本地开发环境一致。
FROM node:24-alpine AS deps
RUN corepack enable
WORKDIR /app

# 先只拷清单，利用镜像层缓存
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/domain/package.json ./packages/domain/
COPY packages/data/package.json ./packages/data/
COPY apps/api/package.json ./apps/api/
# 注意：apps/web 没有自己的 package.json，前端依赖都在根上
# --ignore-scripts：pnpm 12 在 CI 下会因“有构建脚本被忽略”直接失败；
# 而 esbuild 的二进制来自 @esbuild/linux-x64 平台包，不跑 postinstall 也能用。
RUN pnpm install --no-frozen-lockfile --ignore-scripts

# 再拷源码并构建前端
COPY tsconfig.json vitest.config.ts ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm build:web

FROM node:24-alpine AS runtime
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/app/data/app.db \
    WEB_DIST=/app/apps/web/dist

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages ./packages
COPY --from=deps /app/apps ./apps
COPY --from=deps /app/package.json /app/pnpm-workspace.yaml /app/tsconfig.json ./

# 挂载点：Railway 的 Volume 要挂到 /app/data 才能持久化 SQLite
RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# 直接用 node 启动，不走 pnpm：
# corepack 会在每次冷启动时尝试下载 pnpm，慢且依赖网络。
CMD ["node", "node_modules/tsx/dist/cli.mjs", "apps/api/src/server.ts"]

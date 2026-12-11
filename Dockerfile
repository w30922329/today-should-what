# 单容器：一个 Node 进程同时托管前端与接口（架构 ADR-5）
FROM node:22-alpine AS deps
RUN corepack enable
WORKDIR /app

# 先只拷清单，利用镜像层缓存
COPY package.json pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/domain/package.json ./packages/domain/
COPY packages/data/package.json ./packages/data/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

# lockfile 可能不是最新，允许回退解析
COPY pnpm-lock.yaml* ./
RUN pnpm install --no-frozen-lockfile

# 再拷源码并构建前端
COPY tsconfig.json vitest.config.ts ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm build:web

FROM node:22-alpine AS runtime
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

RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["pnpm", "start"]

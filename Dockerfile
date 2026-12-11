# Single container: one Node process serves both the SPA and the API (ADR-5).
#
# Base image is Node 24: node:sqlite requires --experimental-sqlite on Node 22,
# and is importable as-is from 24.
FROM node:24-alpine AS deps
RUN corepack enable
WORKDIR /app

# Copy manifests first so dependency layers stay cached.
COPY package.json pnpm-workspace.yaml ./
COPY pnpm-lock.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/domain/package.json ./packages/domain/
COPY packages/data/package.json ./packages/data/
COPY apps/api/package.json ./apps/api/
# apps/web has no package.json of its own: its deps live in the root package.json.
#
# --ignore-scripts: pnpm 12 fails the install under CI when postinstall scripts
# are skipped (ERR_PNPM_IGNORED_BUILDS). esbuild resolves its binary from the
# @esbuild/linux-x64 platform package, so its postinstall is not required.
RUN pnpm install --no-frozen-lockfile --ignore-scripts

# Copy sources and build the frontend.
COPY tsconfig.json ./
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

# Mount point: persist SQLite by attaching a platform volume at /app/data.
# Do NOT declare VOLUME here: Railway rejects Dockerfiles containing VOLUME.
RUN mkdir -p /app/data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=15s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Start with node directly instead of pnpm: corepack would otherwise download
# pnpm on every cold start.
CMD ["node", "node_modules/tsx/dist/cli.mjs", "apps/api/src/server.ts"]

# Railway / 通用 Docker 构建
# 本文件刻意不使用 # syntax 指令、ARG-in-FROM 与 BuildKit cache mount，
# 以便在任何版本的构建器（含 Railway Metal Builder）上都能通过解析。
# 构建上下文必须是仓库根目录。

FROM node:20.19.6-alpine3.21 AS pnpm-base

ARG PNPM_VERSION=10.30.2
ARG NPM_REGISTRY=https://registry.npmmirror.com/

WORKDIR /app

RUN npm config set registry "${NPM_REGISTRY}" \
    && npm install --global "pnpm@${PNPM_VERSION}" \
    && pnpm config set registry "${NPM_REGISTRY}" \
    && pnpm config set store-dir /pnpm/store \
    && pnpm --version

# 依赖层与源码层分离，代码改动不会重装依赖
FROM pnpm-base AS workspace-deps

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY core/package.json ./core/
COPY web/package.json ./web/
COPY packages/session-contract/package.json ./packages/session-contract/

RUN pnpm install --frozen-lockfile

FROM workspace-deps AS web-builder

COPY web ./web
RUN pnpm -C web build

FROM workspace-deps AS core-builder

COPY packages/session-contract ./packages/session-contract
RUN pnpm -C packages/session-contract build
COPY tools/record-build.cjs ./tools/
COPY core ./core
RUN pnpm -C core build:ts

FROM pnpm-base AS prod-deps

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY core/package.json ./core/
COPY web/package.json ./web/
COPY packages/session-contract/package.json ./packages/session-contract/

RUN pnpm -C core install --prod --frozen-lockfile

# ==========================================

FROM node:20.19.6-alpine3.21 AS runner

WORKDIR /app/core

ENV NODE_ENV=production
ENV TZ=Asia/Shanghai

RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    apk del tzdata

COPY --from=prod-deps /app/node_modules ../node_modules/
COPY --from=prod-deps /app/core/node_modules ./node_modules/
COPY --from=prod-deps /app/package.json ../package.json
COPY --from=prod-deps /app/core/package.json ./package.json

COPY --from=core-builder /app/packages/session-contract/package.json ../packages/session-contract/package.json
COPY --from=core-builder /app/packages/session-contract/dist ../packages/session-contract/dist
COPY --from=core-builder /app/core/src/activity-data ./src/activity-data
COPY --from=core-builder /app/core/client.js ./client.js
COPY --from=core-builder /app/core/dist ./dist
COPY --from=core-builder /app/core/src/gameConfig ./src/gameConfig
COPY --from=core-builder /app/core/src/proto ./src/proto
RUN mkdir -p src/utils data/logs
COPY --from=core-builder /app/core/src/utils/tsdk.wasm ./src/utils/tsdk.wasm
COPY --from=core-builder /app/core/src/utils/tsdk-wx.wasm ./src/utils/tsdk-wx.wasm
COPY --from=web-builder /app/web/dist ../web/dist

RUN chmod -R 755 data

VOLUME ["/app/core/data"]

EXPOSE 3007

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD wget -q --spider "http://127.0.0.1:${PORT:-3007}/api/game-version" || exit 1

CMD ["node", "client.js"]

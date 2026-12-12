# syntax=docker/dockerfile:1

FROM node:24-slim AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.18.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
COPY infra ./infra
COPY skills ./skills
COPY resources ./resources

RUN pnpm install --frozen-lockfile
RUN pnpm db:generate
RUN pnpm --filter @designpod/api build \
  && pnpm --filter @designpod/worker build \
  && pnpm --filter @designpod/web build \
  && node scripts/build-web-server.mjs
RUN pnpm prune --prod

FROM node:24-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl tini \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    DATA_DIR=/data \
    DESIGNPOD_DB_PACKAGE_DIR=/app/packages/db

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist
COPY --from=builder /app/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=builder /app/apps/web/package.json ./apps/web/package.json
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY --from=builder /app/apps/web/dist-server ./apps/web/dist-server
COPY --from=builder /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=builder /app/packages/db/package.json ./packages/db/package.json
COPY --from=builder /app/packages/db/prisma ./packages/db/prisma
COPY --from=builder /app/packages/db/src/generated ./packages/db/src/generated
COPY --from=builder /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=builder /app/skills ./skills
COPY --from=builder /app/resources ./resources
COPY --from=builder /app/infra/sandboxes/computer ./infra/sandboxes/computer

RUN mkdir -p /data && chown -R node:node /data /app

USER node
EXPOSE 3100 5173

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--enable-source-maps", "apps/api/dist/index.js"]

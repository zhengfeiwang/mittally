# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@12.5.1 --activate
WORKDIR /app

FROM base AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build
RUN pnpm prune --prod

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATABASE_PATH=/data/mittally.sqlite
ENV MIGRATIONS_DIR=/app/migrations

# Include Litestream v0.5 (pure Go, Azure SDK v2 with Managed Identity support)
COPY --from=litestream/litestream:0.5 /usr/local/bin/litestream /usr/local/bin/litestream

# Run as non-root user with writable local /data directory for SQLite + pre-restore backups
RUN useradd --system --uid 1001 --create-home mittally \
	&& mkdir -p /data \
	&& chown mittally:mittally /data

COPY --from=build --chown=mittally:mittally /app/build ./build
COPY --from=build --chown=mittally:mittally /app/node_modules ./node_modules
COPY --from=build --chown=mittally:mittally /app/package.json ./package.json
COPY --from=build --chown=mittally:mittally /app/migrations ./migrations
COPY --from=build --chown=mittally:mittally /app/scripts ./scripts
COPY --from=build --chown=mittally:mittally /app/src/lib/server ./src/lib/server
COPY --from=build --chown=mittally:mittally /app/src/lib/types.ts ./src/lib/types.ts
COPY --from=build --chown=mittally:mittally /app/deploy/litestream.yml ./deploy/litestream.yml
COPY --from=build --chown=mittally:mittally --chmod=0755 /app/deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh

USER mittally
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
	CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/deploy/docker-entrypoint.sh"]
CMD ["node", "build/index.js"]

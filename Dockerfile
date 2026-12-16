FROM node:24.22.1-slim AS base
WORKDIR /app
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
COPY package.json .
COPY pnpm-lock.yaml .
COPY pnpm-workspace.yaml .

RUN corepack enable
RUN corepack install

FROM base AS deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --prod --frozen-lockfile

FROM deps AS builder
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
ENV NODE_OPTIONS="--max-old-space-size=4096"
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm build

FROM base AS runtime
ARG TARGETARCH
WORKDIR /app

# Install cloudflared for remote access tunnel support
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${TARGETARCH}" \
       -o /usr/local/bin/cloudflared \
    && chmod +x /usr/local/bin/cloudflared \
    && apt-get purge -y curl \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*

COPY package.json version.json ./
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=builder /app/server ./server
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/src ./src

ENV NODE_ENV=production
ENV MALLOC_ARENA_MAX=2
# Keep server backups inside the persistent save volume.
ENV RISU_BACKUP_DIR=/app/save/backups
EXPOSE 6001

CMD ["node", "--run", "runserver"]

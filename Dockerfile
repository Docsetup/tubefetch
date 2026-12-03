# ---- Build stage: Next.js app ----
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Throwaway DATABASE_URL: the db module throws at import time if the variable
# is missing, and the build container has no .env. The runtime stage gets the
# real one from the host (Render env vars); pools connect lazily, never at build.
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
RUN npm run build

# ---- Build stage: bgutil PO-token server (pinned to 2.0.2) ----
# Baked into the runtime image so bot-check workarounds work out of the box on
# Render/Docker with zero setup. The pip plugin version installed below MUST
# match this server version.
FROM node:22-bookworm-slim AS potbuilder
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider /src
WORKDIR /src/server
RUN npm ci --no-audit --no-fund \
 && npx tsc \
 && npm prune --omit=dev

# ---- Runtime stage ----
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

# System dependencies: ffmpeg (merge/convert) + python3/pip (yt-dlp engine).
# yt-dlp: the download engine (latest at build time; self-updates at every boot).
# bgutil-ytdlp-pot-provider: yt-dlp plugin that fetches proof-of-origin (PO)
# tokens from the local POT server below — the cookie-free fix for
# datacenter-IP bot checks. Version pinned to match the potbuilder stage.
# curl_cffi: enables yt-dlp's `--impersonate` (browser TLS-fingerprint riding),
# used when YTDLP_IMPERSONATE is set.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --no-cache-dir --break-system-packages yt-dlp bgutil-ytdlp-pot-provider==2.0.2 curl_cffi

# The app auto-starts this server on boot (src/lib/pot-server.ts via
# src/instrumentation.ts) and points yt-dlp at it (ytdlp.ts potBaseUrl()).
COPY --from=potbuilder /src/server /opt/bgutil/server
ENV BGUTIL_SERVER_HOME=/opt/bgutil/server
ENV BGUTIL_PORT=4416

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/package-lock.json ./package-lock.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/next.config.ts ./next.config.ts

# Render (and most PaaS) inject PORT and expect the app on 0.0.0.0
ENV HOSTNAME=0.0.0.0
EXPOSE 3000

# Self-update yt-dlp at every boot: YouTube breaks old extractor versions
# often, and Render caches Docker layers, so the pip-installed yt-dlp inside a
# cached image can silently become months old — the #1 cause of "bot check"
# errors that are really just a broken extractor. Best-effort; never blocks boot.
CMD ["sh", "-c", "timeout 180 python3 -m pip install --no-cache-dir --break-system-packages -U yt-dlp >/tmp/ytdlp-update.log 2>&1 || true; exec npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
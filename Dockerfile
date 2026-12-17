# syntax=docker/dockerfile:1

# Prisma 7 is driver-adapter based (no bundled query engine), so Alpine is safe
# — there is no native engine that needs glibc/OpenSSL.
# shared-base:begin  (CI hashes everything up to shared-base:end to name the prebuilt
# chromium image; bump CHROMIUM_REV to pick up a newer Chromium)
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app

# ---- chromium: the heavy (~950 MB) layer, kept apart from everything that changes ----
# CI builds this stage once, pushes it to GHCR, and every branch builds `runner` on
# that same image (--build-context chromium=docker-image://...), so the server stores
# one copy instead of one per branch. Without CI this is just an ordinary stage.
FROM base AS chromium
ARG CHROMIUM_REV=1
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nextjs -G nodejs
# Server-side PDF printing (lib/print/pdf.ts): a headless Chromium lays out
# every printed document, so page breaks are the same whatever browser asked.
# The Noto fonts are for the page-number footer, which Chromium draws with
# system fonts (the documents themselves use the app's self-hosted fonts).
RUN apk add --no-cache chromium font-noto font-noto-arabic
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
# shared-base:end

# ---- deps: install ALL dependencies (dev included; needed to build) ----
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# ---- builder: generate the Prisma client, then build Next (standalone) ----
# This stage keeps the full toolchain (Prisma CLI, tsx, seeds) and is reused by
# the compose `migrate` service to run migrations and seeds.
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm exec prisma generate
ENV NEXT_TELEMETRY_DISABLED=1
# A real DB is not needed to build; a placeholder keeps module init from throwing.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
RUN pnpm build

# ---- runner: slim production image (standalone output only) ----
FROM chromium AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Resolve stack traces through the source maps below, so a crash in the
# container log names a real file and line instead of a minified chunk offset.
ENV NODE_OPTIONS=--enable-source-maps

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# The standalone tracer copies the server chunks but not their `.map` siblings,
# which makes `serverSourceMaps` useless inside the image. Re-copy the builder's
# full `.next/server` (a superset of the traced one) so the maps come with it.
# ~50 MB of maps, only ever read when an error is being formatted.
COPY --from=builder --chown=nextjs:nodejs /app/.next/server ./.next/server

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]

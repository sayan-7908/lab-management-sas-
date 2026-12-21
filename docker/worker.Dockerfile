# syntax=docker/dockerfile:1.7

# College Code Hub submission worker image (BullMQ + Judge0 client).
# The worker has no public ports and never executes student code itself; it
# only calls the isolated Judge0 CE service and persists results.
#
# Stages:
#   deps   - install exact dependencies from the committed package-lock.json
#   runner - Prisma Client + TypeScript source executed with tsx (non-root)

FROM node:24-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# Prisma engines and @node-rs/argon2 need OpenSSL and CA certificates.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS runner
ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.json ./
COPY prisma ./prisma
RUN npx prisma generate
COPY src ./src

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs worker

USER worker

# Worker image entrypoint. Invoke the installed tsx CLI directly with Node
# instead of through npx so the non-root system user does not need a writable
# npm cache or home directory.
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/worker/index.ts"]

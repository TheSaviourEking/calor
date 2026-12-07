FROM oven/bun:1.3.6 AS base

FROM base AS deps
WORKDIR /app
COPY package.json bun.lockb* bun.lock* ./
COPY prisma ./prisma
RUN bun install --frozen-lockfile

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN bunx prisma generate
ARG DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
ENV DATABASE_URL=$DATABASE_URL
ENV STANDALONE=true
# Public (NEXT_PUBLIC_*) values only, base64 so newlines survive. Never a secret.
ARG PUBLIC_ENV_B64=""
RUN echo "$PUBLIC_ENV_B64" | base64 -d > .env.production \
 && bun run build:vps \
 && rm -f .env.production .next/standalone/.env.production

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules ./node_modules
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
# Migrations run as a one-shot (bunx prisma migrate deploy) from this same image, never on start.
CMD ["bun", "server.js"]

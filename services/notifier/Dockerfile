FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@8.15.0 --activate

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY services/notifier ./services/notifier
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @blinkut/notifier build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/notifier/dist ./services/notifier/dist
COPY --from=builder /app/services/notifier/package.json ./services/notifier/
CMD ["node", "services/notifier/dist/index.js"]

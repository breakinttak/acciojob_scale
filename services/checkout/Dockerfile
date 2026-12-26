FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@8.15.0 --activate

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY services/checkout ./services/checkout
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @blinkut/checkout build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/checkout/dist ./services/checkout/dist
COPY --from=builder /app/services/checkout/package.json ./services/checkout/
EXPOSE 3003
CMD ["node", "services/checkout/dist/index.js"]

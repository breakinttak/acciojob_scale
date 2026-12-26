FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@8.15.0 --activate

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY services/payment-mock ./services/payment-mock
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @blinkut/payment-mock build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/payment-mock/dist ./services/payment-mock/dist
COPY --from=builder /app/services/payment-mock/package.json ./services/payment-mock/
EXPOSE 3004
CMD ["node", "services/payment-mock/dist/index.js"]

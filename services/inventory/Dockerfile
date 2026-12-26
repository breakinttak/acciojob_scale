FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@8.15.0 --activate

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY services/inventory ./services/inventory
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @blinkut/inventory build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/inventory/dist ./services/inventory/dist
COPY --from=builder /app/services/inventory/package.json ./services/inventory/
EXPOSE 3002
CMD ["node", "services/inventory/dist/index.js"]

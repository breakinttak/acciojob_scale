FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@8.15.0 --activate

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages ./packages
COPY services/catalog ./services/catalog
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @blinkut/catalog build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/catalog/dist ./services/catalog/dist
COPY --from=builder /app/services/catalog/package.json ./services/catalog/
EXPOSE 3001
CMD ["node", "services/catalog/dist/index.js"]

# ===== Build Stage =====
FROM node:22-alpine AS builder

RUN npm config set registry https://registry.npmmirror.com && corepack enable && corepack prepare pnpm@9 --activate

WORKDIR /app

RUN pnpm config set registry https://registry.npmmirror.com

COPY package.json pnpm-lock.yaml ./

RUN pnpm install --frozen-lockfile

COPY . .

RUN BUILD_TIME=$(TZ=Asia/Shanghai date +"%Y-%m-%d %H:%M:%S CST") && \
    NEXT_PUBLIC_BUILD_TIME="${BUILD_TIME}" pnpm next build && \
    pnpm tsup src/server.ts --format cjs --platform node --target node22 --outDir dist --no-splitting --no-minify

# ===== Production Stage =====
FROM node:22-alpine AS runner

RUN npm config set registry https://registry.npmmirror.com && corepack enable && corepack prepare pnpm@9 --activate

WORKDIR /app

RUN pnpm config set registry https://registry.npmmirror.com

COPY --from=builder /app/package.json ./
COPY --from=builder /app/pnpm-lock.yaml ./

RUN pnpm install --frozen-lockfile

ENV NODE_ENV=production
ENV PORT=5000

COPY --from=builder /app/.next ./.next
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.ts ./
COPY --from=builder /app/proxy-list.txt ./

EXPOSE 5000

CMD ["node", "dist/server.js"]

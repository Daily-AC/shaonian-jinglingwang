FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS builder

WORKDIR /build

COPY package.json package-lock.json ./
ARG NPM_CONFIG_REGISTRY=https://registry.npmmirror.com
RUN npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY src/ ./src/
COPY shared/ ./shared/
COPY server/ ./server/
COPY public/ ./public/
COPY releases/ ./releases/

# Optional external static asset CDN base URL (leave empty to serve ./assets locally).
ARG VITE_CDN_BASE=
ENV VITE_CDN_BASE=$VITE_CDN_BASE

RUN npm run build && npm prune --omit=dev

FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8795 \
    BIND=0.0.0.0 \
    SNJLW_DB_PATH=/data/snjlw.sqlite

COPY --from=builder --chown=1000:1000 /build/package.json ./
COPY --from=builder --chown=1000:1000 /build/node_modules ./node_modules
COPY --from=builder --chown=1000:1000 /build/dist ./dist
COPY --from=builder --chown=1000:1000 /build/dist-server ./dist-server
COPY --from=builder --chown=1000:1000 /build/releases ./releases

RUN node -e "import('node:sqlite').then(() => console.log('sqlite ok'))"

USER 1000:1000

EXPOSE 8795

CMD ["node", "dist-server/server/index.js"]

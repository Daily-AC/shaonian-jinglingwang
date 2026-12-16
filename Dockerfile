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

# Optional external static media CDN build args (media-only; leave empty to serve ./assets locally).
ARG VITE_CDN_BASE=
ARG VITE_ASSET_MIRRORS=
ARG VITE_ASSET_VERSION=
ARG VITE_ASSET_LOCAL_WEBP=
# Set to 1 only when verified external media CDN hosts all static media and duplicate local media can be trimmed.
ARG SNJLW_SLIM_CDN_MEDIA=0

ENV VITE_CDN_BASE=$VITE_CDN_BASE \
    VITE_ASSET_MIRRORS=$VITE_ASSET_MIRRORS \
    VITE_ASSET_VERSION=$VITE_ASSET_VERSION \
    VITE_ASSET_LOCAL_WEBP=$VITE_ASSET_LOCAL_WEBP

RUN npm run build

# Stage minimal server-only runtime dependencies (only `ws`, ~196 KB instead of 146 MB frontend node_modules).
RUN mkdir -p /runtime-deps/node_modules && \
    cp -a /build/node_modules/ws /runtime-deps/node_modules/ws && \
    if [ "$SNJLW_SLIM_CDN_MEDIA" = "1" ]; then \
      find /build/dist/assets -type f -name '*.webp' | while read -r wp; do \
        png="${wp%.webp}.png"; \
        [ -f "$png" ] && rm -f "$png"; \
      done; \
    fi

FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8795 \
    BIND=0.0.0.0 \
    SNJLW_DB_PATH=/data/snjlw.sqlite \
    SNJLW_TELEMETRY_SINK=spool \
    SNJLW_MEM_LIMIT_MB=384

COPY --from=builder --chown=1000:1000 /build/package.json ./
COPY --from=builder --chown=1000:1000 /runtime-deps/node_modules ./node_modules
COPY --from=builder --chown=1000:1000 /build/dist ./dist
COPY --from=builder --chown=1000:1000 /build/dist-server ./dist-server
COPY --from=builder --chown=1000:1000 /build/releases ./releases

RUN node -e "Promise.all([import('node:sqlite'), import('ws')]).then(() => console.log('runtime deps ok'))"

USER 1000:1000

EXPOSE 8795

CMD ["node", "dist-server/server/index.js"]

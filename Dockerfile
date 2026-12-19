# ── Stage 1: Base ───────────────────────────────────────
FROM node:24-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

# ── Stage 2: Build ──────────────────────────────────────
FROM base AS build
WORKDIR /app

# Install dependencies first (layer cache)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
COPY apps/client/package.json apps/client/
COPY apps/client/stubs/ apps/client/stubs/
COPY packages/crypto/package.json packages/crypto/
COPY packages/note-format/package.json packages/note-format/
COPY packages/transfer/package.json packages/transfer/
COPY workers/instances/package.json workers/instances/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# Copy source and build
COPY . .
RUN pnpm --filter @skysend/crypto --filter @skysend/note-format --filter @skysend/transfer --filter @skysend/server --filter @skysend/web --filter @skysend/cli build

# ── Stage 3: Production dependencies ───────────────────
FROM base AS deploy
WORKDIR /app

# Copy workspace config for pnpm install --prod
COPY --from=build /app/package.json ./
COPY --from=build /app/pnpm-lock.yaml ./
COPY --from=build /app/pnpm-workspace.yaml ./

# Copy built artifacts
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/package.json ./apps/server/
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/apps/web/package.json ./apps/web/
COPY --from=build /app/apps/cli/dist ./apps/cli/dist
COPY --from=build /app/apps/cli/package.json ./apps/cli/
COPY --from=build /app/packages/crypto/dist ./packages/crypto/dist
COPY --from=build /app/packages/crypto/package.json ./packages/crypto/
COPY --from=build /app/packages/note-format/dist ./packages/note-format/dist
COPY --from=build /app/packages/note-format/package.json ./packages/note-format/
COPY --from=build /app/packages/transfer/dist ./packages/transfer/dist
COPY --from=build /app/packages/transfer/package.json ./packages/transfer/

# Install production dependencies only. better-sqlite3 ships a prebuilt binary for every
# platform, and the image only needs the one for its own (Alpine is musl). Deleting the
# rest in the same layer keeps them out of the image.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --prod --frozen-lockfile && \
    find /app/node_modules/.pnpm -path "*/better-sqlite3/prebuilds/*" \
      ! -name "linuxmusl-$(node -p process.arch).node" -delete

# ── Stage 4: Runtime ───────────────────────────────────
# Starts again from the plain Node image, so pnpm and the copy Corepack downloaded for it stay
# behind in the stages above. The server never runs a package manager, so npm, Corepack and
# Yarn from the base image go as well. They only carried advisories that scanners report.
FROM node:24-alpine AS runtime
WORKDIR /app

RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /root/.npm /root/.cache

COPY --from=deploy /app /app

# Make CLI available as 'skysend-cli' command
RUN ln -s /app/apps/cli/dist/index.js /usr/local/bin/skysend-cli && \
    chmod +x /app/apps/cli/dist/index.js

# Pull the Alpine fixes that came out after the base image was built, then install su-exec for
# runtime UID/GID switching
RUN apk upgrade --no-cache && apk add --no-cache su-exec

# Create non-root user with default UID/GID
RUN addgroup -g 1001 skysend && \
    adduser -u 1001 -G skysend -s /bin/sh -D skysend

# Ensure all app files are readable by the non-root user
RUN chmod -R a+rX /app

# Create data and uploads directories
RUN mkdir -p /data/db /uploads && \
    chown -R skysend:skysend /data /uploads

# Copy entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Environment defaults for Docker
ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV UPLOADS_DIR=/uploads
ENV HOST=0.0.0.0
ENV PORT=3000
ENV PUID=1001
ENV PGID=1001
ENV SKIP_CHOWN=false

VOLUME ["/data", "/uploads"]
EXPOSE 3000

ENTRYPOINT ["docker-entrypoint.sh"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(r=>{if(!r.ok)throw r;process.exit(0)}).catch(()=>process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
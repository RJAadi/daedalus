# Multi-stage build for Daedalus. Build from the repository root:
#   docker build -f deploy/Dockerfile -t daedalus:local .

# Build stage: the web app, the server bundle, and draw.io (downloaded from its
# GitHub release and checked against the SHA-256 in scripts/drawio.json; the
# build context leaves out server/vendor/, so it is always this download)
FROM node:24-alpine AS builder

WORKDIR /build

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci

COPY . .

# fetch:drawio, then the web app into server/public and the server into server/dist
RUN npm run build

RUN test -f server/public/index.html && test -f server/public/THIRD-PARTY-LICENSES.txt && test -f server/dist/main.js && \
    test -f "server/vendor/drawio/$(node -p "require('./scripts/drawio.json').version")/index.html"

# Runtime dependencies: the server's and those of the shared code it bundles
FROM node:24-alpine AS deps

WORKDIR /build

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci --omit=dev --workspace=server --workspace=shared --ignore-scripts

# Runtime stage
FROM node:24-alpine

# The data directory, the one place the node user can write
RUN mkdir -p /data && chown -R node:node /data

# The app's files are root's (COPY's default) and read-only to the node user, so the running server can't change its own code
WORKDIR /app

COPY --from=deps /build/node_modules ./node_modules
COPY --from=builder /build/package.json ./

# The server bundle (with its migrations and seed files), the web app and draw.io
COPY --from=builder /build/server/dist ./server/dist
COPY --from=builder /build/server/public ./server/public
COPY --from=builder /build/server/vendor/drawio ./server/vendor/drawio

# The licences, in /app/licenses: Daedalus's (LICENSE) and NOTICE; LICENSES/ (the full Apache License 2.0 and
# guesslang's); the fonts' and the icons'; and the web build's list of every bundled package with its licence texts
COPY --from=builder /build/LICENSE /build/NOTICE ./licenses/
COPY --from=builder /build/LICENSES/ ./licenses/
COPY --from=builder /build/web/src/assets/fonts/LICENSE-google-sans-flex.txt \
    /build/web/src/assets/fonts/LICENSE-google-sans-code.txt \
    /build/web/src/assets/icons/LICENSE-material-symbols.txt \
    /build/server/public/THIRD-PARTY-LICENSES.txt ./licenses/

USER node

ENV HOST=0.0.0.0 \
    PORT=4790 \
    DATA_DIR=/data \
    NODE_ENV=production

VOLUME /data

EXPOSE 4790

# Health check, on the port the server listens on (PORT, 4790 by default)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${PORT:-4790}/api/health" || exit 1

CMD ["node", "server/dist/main.js"]

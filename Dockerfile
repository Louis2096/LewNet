# syntax=docker/dockerfile:1
#
# LewNet – Produktions-Image
#
#   docker build -t lewnet .
#   docker run -d --name lewnet -p 3000:3000 -v lewnet-data:/data lewnet
#
# Daten (SQLite-Datenbank, Anhänge, Schlüssel) liegen im Volume /data.
# Ein anderes Basis-Image (z. B. einen Registry-Spiegel) wählen Sie mit
#   docker build --build-arg NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim .

ARG NODE_IMAGE=node:22-bookworm-slim

# ---- Laufzeit-Abhängigkeiten des Servers (ohne Entwicklungspakete) -------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# Install-Skripte werden übersprungen: better-sqlite3 bringt fertige Binaries für
# Linux x64/arm64 (glibc und musl) mit. Nur wenn das Laden scheitert (andere
# Plattform), werden Compiler installiert und das Modul aus dem Quellcode gebaut.
RUN npm ci --omit=dev --workspace @lewnet/server --ignore-scripts --no-audit --no-fund
RUN node -e "new (require('better-sqlite3'))(':memory:').prepare('select 1').get()" \
 || (apt-get update \
     && apt-get install -y --no-install-recommends python3 make g++ \
     && rm -rf /var/lib/apt/lists/* \
     && cd node_modules/better-sqlite3 && npm run build-release \
     && node -e "new (require('better-sqlite3'))(':memory:').prepare('select 1').get()")

# ---- Build: Web-Frontend (Vite) und Server-Bundle (esbuild) ---------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# Install-Skripte sind für den Build nicht nötig (native Module werden hier nicht ausgeführt)
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# ---- Laufzeit-Image ------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app ./
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]

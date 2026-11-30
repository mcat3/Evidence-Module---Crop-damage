# ---- dependencies ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- runtime (standalone server, no node_modules tree) ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    AGRI_API_URL=http://agri-api:8000 \
    MINING_API_URL=http://mining-api:8000
RUN addgroup -S solaris && adduser -S -G solaris -u 10001 solaris
COPY --from=build --chown=solaris:solaris /app/.next/standalone ./
COPY --from=build --chown=solaris:solaris /app/.next/static ./.next/static
COPY --from=build --chown=solaris:solaris /app/public ./public
USER solaris
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --retries=12 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "server.js"]

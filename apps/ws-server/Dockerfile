# The ws-server image (Render, and `docker compose --profile deploy`). Build from the repo root:
#   docker build -f apps/ws-server/Dockerfile .
# Only the ws-server workspace is installed; apps/web is never in the build context.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/ws-server/package.json apps/ws-server/
RUN npm ci -w apps/ws-server
COPY apps/ws-server apps/ws-server
RUN npm run build -w apps/ws-server

FROM node:24-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/ws-server/package.json apps/ws-server/
RUN npm ci -w apps/ws-server --omit=dev && npm cache clean --force

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=384
COPY --from=prod-deps /app/package.json /app/package-lock.json ./
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=prod-deps /app/apps/ws-server apps/ws-server
COPY --from=build /app/apps/ws-server/dist apps/ws-server/dist
# Migrations run at startup (Render's free plan has no pre-deploy step).
COPY apps/ws-server/drizzle apps/ws-server/drizzle
# Writable only for the PGlite fallback, used when DATABASE_URL is unset.
RUN mkdir apps/ws-server/.data && chown node:node apps/ws-server/.data
USER node
CMD ["node","apps/ws-server/dist/index.js"]

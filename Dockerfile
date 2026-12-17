# Popoche — image unique : l'API sert aussi le front buildé.
FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY scripts/seed/package.json scripts/seed/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    POPOCHE_DB=/data/popoche.db \
    POPOCHE_WEB_DIST=/app/web
# Seuls les modules natifs restent hors du bundle.
RUN echo '{"type":"module","private":true}' > package.json \
 && npm install --omit=dev --no-audit --no-fund better-sqlite3@12.11.1 @node-rs/argon2@2.2.2 \
 && npm cache clean --force
COPY --from=build /src/apps/api/dist ./
COPY --from=build /src/apps/web/dist ./web
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "main.mjs"]

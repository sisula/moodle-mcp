# ============================================================================
# MOODLE-MCP Universal AI Integration Gateway (lms.sab.ac.lk)
# Multi-Stage Production Dockerfile with PM2 Supervision
# ============================================================================

# Stage 1: Build
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json tsconfig.json ./
RUN npm ci

COPY src ./src
RUN npm run build

# Stage 2: Production Runtime
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

# Install PM2 for in-container cluster supervision
RUN npm install -g pm2@5

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY ecosystem.config.cjs ./

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3000/health || exit 1

USER node

CMD ["pm2-runtime", "start", "ecosystem.config.cjs"]

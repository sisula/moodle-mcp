# Multi-stage build for the React/Vite frontend + Nginx reverse proxy
FROM node:22-alpine AS builder

WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci

COPY web ./
RUN npm run build

FROM nginx:1.27-alpine AS runner

COPY nginx/nginx.tunnel.conf /etc/nginx/nginx.conf
COPY --from=builder /app/web/dist /usr/share/nginx/html

EXPOSE 8080

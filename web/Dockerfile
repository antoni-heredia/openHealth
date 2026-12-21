# The web container: builds the app, serves it with nginx and passes /api to the api container.
FROM node:24-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci --no-audit --no-fund
COPY core/ core/
COPY frontend/ frontend/
RUN cd frontend && npm run build && cp dist/index.html dist/index.html.orig

FROM nginx:1.29-alpine
COPY --from=build /app/frontend/dist /srv/app
COPY web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY web/40-base-path.sh /docker-entrypoint.d/40-base-path.sh
RUN chmod +x /docker-entrypoint.d/40-base-path.sh
# CLIENT_IP: who the api counts as the visitor. Behind Cloudflare: $http_cf_connecting_ip
ENV BASE_PATH="" BACKEND="api:3000" MAX_UPLOAD_MB="16" CLIENT_IP='$remote_addr' NGINX_ENVSUBST_FILTER="^(BASE_PATH|BACKEND|MAX_UPLOAD_MB|CLIENT_IP)$"

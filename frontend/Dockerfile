FROM public.ecr.aws/docker/library/node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS build

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
# Empty base: the browser calls the nginx origin, which proxies /api and /health to the backend.
ARG VITE_API_BASE_URL=
ARG VITE_AUTH_PROVIDER=pingfederate
ARG VITE_LOCAL_AUTH_BYPASS=false
ARG VITE_DEVELOPER_LIVE_REPORT=false
ARG VITE_DEVELOPER_SERVICE_ACCOUNT=false
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_AUTH_PROVIDER=$VITE_AUTH_PROVIDER \
	VITE_LOCAL_AUTH_BYPASS=$VITE_LOCAL_AUTH_BYPASS \
	VITE_DEVELOPER_LIVE_REPORT=$VITE_DEVELOPER_LIVE_REPORT \
	VITE_DEVELOPER_SERVICE_ACCOUNT=$VITE_DEVELOPER_SERVICE_ACCOUNT
RUN npm run build

FROM cgr.dev/chainguard/nginx:latest@sha256:dc9595d10f629d75a1e28e7879d512b48f079d39138b7f3721e9902220c69539 AS runtime

COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
	CMD ["/usr/sbin/nginx", "-t"]

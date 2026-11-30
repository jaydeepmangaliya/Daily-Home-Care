# Stage 1: Build React + Vite frontend
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

ARG VITE_MAP_PROVIDER=google
ARG VITE_GOOGLE_MAPS_KEY=
ENV VITE_MAP_PROVIDER=$VITE_MAP_PROVIDER
ENV VITE_GOOGLE_MAPS_KEY=$VITE_GOOGLE_MAPS_KEY

COPY . .
RUN npm run build

# Stage 2: Serve static SPA + reverse proxy API/WS/Socket.io via Nginx
FROM nginx:1.27-alpine
RUN mkdir -p /etc/nginx/dhc /var/www/acme /etc/nginx/certs
COPY nginx.conf /etc/nginx/dhc/nginx.conf
COPY nginx-ssl.conf /etc/nginx/dhc/nginx-ssl.conf
COPY docker-entrypoint.sh /usr/local/bin/dhc-entrypoint.sh
RUN chmod +x /usr/local/bin/dhc-entrypoint.sh
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80 443
CMD ["/usr/local/bin/dhc-entrypoint.sh"]

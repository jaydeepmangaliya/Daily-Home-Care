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
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

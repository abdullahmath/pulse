# Pulse as a static site behind nginx (used by Coolify or any Docker host). Coolify's proxy adds HTTPS,
# which browsers require before they allow the camera.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY . .
RUN node build.mjs

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/nginx-headers.conf /etc/nginx/pulse-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80

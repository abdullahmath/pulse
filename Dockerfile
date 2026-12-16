# Pulse as a static site behind nginx (used by Coolify or any Docker host). Coolify's proxy adds HTTPS,
# which browsers require before they allow the camera.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY . .
RUN node build.mjs

FROM nginx:1.27-alpine
# nginx's type table has no .mjs/.cjs, and browsers refuse module scripts without a JavaScript type. A types{} block in
# nginx.conf would replace the whole table (HTML then goes out as octet-stream), so extend the table itself.
RUN sed -E -i 's/((application|text)\/javascript[[:space:]]+)js;/\1js mjs cjs;/' /etc/nginx/mime.types && grep -q 'js mjs cjs;' /etc/nginx/mime.types
# The web app manifest needs its own type for browsers to install the site (added only if this nginx lacks it).
RUN grep -q webmanifest /etc/nginx/mime.types || sed -i 's|^}|    application/manifest+json webmanifest; }|' /etc/nginx/mime.types && grep -q webmanifest /etc/nginx/mime.types
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/nginx-headers.conf /etc/nginx/pulse-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80

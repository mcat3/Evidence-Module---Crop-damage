# Stage 1: vendor the map libraries from npm (no CDN at runtime).
FROM node:22-alpine AS vendor
WORKDIR /build
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund \
 && mkdir -p /vendor/leaflet /vendor/geoman /vendor/proj4 \
 && cp -r node_modules/leaflet/dist/* /vendor/leaflet/ \
 && cp node_modules/@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css \
       node_modules/@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.js /vendor/geoman/ \
 && cp node_modules/proj4/dist/proj4.js /vendor/proj4/

# Stage 2: static site + same-origin API proxy.
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=vendor /vendor /usr/share/nginx/html/vendor
COPY index.html /usr/share/nginx/html/
COPY src /usr/share/nginx/html/src
EXPOSE 80

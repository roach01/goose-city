FROM node:26.3.0-bookworm-slim AS build
ARG HTTP_PROXY
ARG HTTPS_PROXY
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build
FROM nginx:1.29-alpine
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
RUN chmod -R a+rX /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]

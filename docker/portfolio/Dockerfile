# syntax=docker/dockerfile:1.7
#
# 76techs portfolio (public site + /admin) built with its production command and served the way the
# existing S3 + CloudFront distribution is planned to serve it (docs/ADMIN_CLOUDFRONT_ROUTING_PLAN.md).
# Build context: ../76techs-portfolio. Additional context "portfolio-config": ./docker/portfolio.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.28-alpine AS cdn
# Rendered by the image entrypoint, which substitutes defined environment variables only.
COPY --from=portfolio-config nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80

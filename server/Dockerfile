FROM node:20-alpine AS base
WORKDIR /app

ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src

# Non-root hardened runtime user
RUN addgroup -S zing && adduser -S zing -G zing
USER zing

EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/readyz || exit 1

CMD ["node", "src/index.mjs"]

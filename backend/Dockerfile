FROM node:22-slim AS builder
WORKDIR /app

# Build tools only in builder stage if argon2 needs compiling from source
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Create non-root runtime user
RUN groupadd -r app && useradd -r -g app -d /app -s /usr/sbin/nologin app \
  && mkdir -p /var/app/artifacts && chown -R app:app /var/app/artifacts

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/argon2 ./node_modules/argon2

USER app
EXPOSE 4000
CMD ["node", "dist/server.js"]




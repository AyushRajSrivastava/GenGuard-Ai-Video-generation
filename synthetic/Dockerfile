FROM node:22-alpine

# Use system Chromium from Alpine so we avoid the 743 MB Playwright Noble image download
# while still driving real headless Chromium through the built frontend.
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont

ENV CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY src ./src
RUN addgroup -S synth && adduser -S synth -G synth && chown -R synth:synth /app
USER synth
EXPOSE 9102
CMD ["node", "src/index.mjs"]

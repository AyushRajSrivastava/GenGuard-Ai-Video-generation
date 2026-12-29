FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY src ./src
USER pwuser
EXPOSE 9102
CMD ["node", "src/index.mjs"]

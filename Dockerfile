# Lafzen game server: serves the web client, the REST API and Socket.IO on one port.
#   docker build -t lafzen .
#   docker run -p 3000:3000 -e DAILY_SALT=<long random secret> -v lafzen-data:/app/var lafzen
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server/src ./server/src
COPY shared ./shared
COPY client ./client
COPY data/words_tr.txt data/words_common.tsv data/blacklist.txt ./data/

# Daily results and challenges are written here; mount a volume so they survive redeploys.
RUN mkdir -p var && chown node:node var
VOLUME /app/var
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "server/src/index.mjs"]

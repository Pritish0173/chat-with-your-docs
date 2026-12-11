FROM node:22-slim
WORKDIR /app

# `ps` lets the process runner stop the web and API processes together.
RUN apt-get update && apt-get install -y --no-install-recommends procps && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
# Runs the API (localhost only) and the web server, which proxies /api to it.
CMD ["npm", "start"]

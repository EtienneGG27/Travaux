FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/data.sqlite UPLOAD_DIR=/data/uploads BACKUP_DIR=/data/backups
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK CMD wget -qO- http://localhost:3000/robots.txt >/dev/null || exit 1
CMD ["node", "--no-warnings", "server.js"]

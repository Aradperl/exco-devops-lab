FROM node:22-alpine

WORKDIR /app

# Copy manifests first so the dependency layer is cached when only code changes
COPY package.json ./
RUN npm install --omit=dev

COPY server.js ./

ENV PORT=3000
EXPOSE 3000

USER node
CMD ["node", "server.js"]

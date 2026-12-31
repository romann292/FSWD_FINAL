FROM node:22-bookworm-slim AS build
WORKDIR /opt/umbra
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm test && npm prune --omit=dev
FROM node:22-bookworm-slim
# The service runs node alone: patch the system and drop unused package tools.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /opt/umbra
COPY --from=build /opt/umbra/node_modules node_modules
COPY --from=build /opt/umbra/dist dist
COPY --from=build /opt/umbra/public public
COPY data data
COPY scripts scripts
COPY package.json package.json
ENV HOST=0.0.0.0
USER node
EXPOSE 3000
CMD ["node","dist/main.js"]

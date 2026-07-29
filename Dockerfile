# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage base: dependencias comunes
# ---------------------------------------------------------------------------
FROM node:20-alpine AS base
WORKDIR /app
COPY package.json ./
RUN npm install

# ---------------------------------------------------------------------------
# Stage dev: incluye devDependencies (nodemon) y monta el código como volumen
# (ver docker-compose.dev.yml). La imagen en sí no necesita copiar el código,
# porque en dev se monta por bind mount para hot-reload.
# ---------------------------------------------------------------------------
FROM base AS dev
ENV NODE_ENV=development
EXPOSE 3000
CMD ["npm", "run", "dev"]

# ---------------------------------------------------------------------------
# Stage prod: solo dependencias de produccion, copia el código, sin nodemon
# ---------------------------------------------------------------------------
FROM node:20-alpine AS prod
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]

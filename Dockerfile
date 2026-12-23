# Uma imagem para os dois processos: o Compose escolhe entre dist/server.js e dist/worker.js.

FROM node:24-alpine AS frontend
WORKDIR /app/Frontend
COPY Frontend/package.json Frontend/package-lock.json ./
RUN npm ci
COPY Frontend/ ./
RUN npm run build

FROM node:24-alpine AS backend
WORKDIR /app/Backend
# O postinstall gera o client do Prisma: precisa do schema e do tsconfig, que define a extensão dos imports.
COPY Backend/package.json Backend/package-lock.json Backend/prisma.config.ts Backend/tsconfig.json ./
COPY Backend/prisma ./prisma
RUN npm ci
COPY Backend/src ./src
RUN npm run build

# Aplica as migrations e termina. Aproveita a etapa anterior, que tem a CLI do Prisma.
FROM backend AS migrate
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# Só o que roda em produção: sem TypeScript, testes nem a CLI do Prisma.
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/Backend
COPY Backend/package.json Backend/package-lock.json ./
# Sem optional e peer: trariam a CLI do Prisma e o TypeScript, que só servem para compilar.
# Sem scripts: o postinstall precisa da CLI, e o client já vem compilado em dist.
RUN npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts && npm cache clean --force
COPY --from=backend /app/Backend/dist ./dist
COPY --from=frontend /app/Frontend/dist ../Frontend/dist
USER node
CMD ["node", "dist/server.js"]

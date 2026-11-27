# Imagen del agente de Ordenes de Compra SAP (Node 20+, TypeScript ejecutado con tsx).
FROM node:20-slim

ENV NODE_ENV=production
WORKDIR /app

# Dependencias (incluye tsx y typescript, necesarios para ejecutar el TypeScript).
COPY package.json package-lock.json ./
RUN npm ci --include=dev

# Codigo y datos de solo lectura. .env, out/ y node_modules no se copian (ver .dockerignore).
COPY tsconfig.json demo.ts ./
COPY agent ./agent
COPY src ./src
COPY web ./web
COPY scripts ./scripts
COPY fixtures ./fixtures
COPY fixtures-extra ./fixtures-extra

# out/ es la unica carpeta con escritura; el usuario node no es root.
RUN mkdir -p /app/out && chown -R node:node /app/out
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node_modules/.bin/tsx", "src/server.ts"]

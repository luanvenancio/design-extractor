# --- Estágio Base ---
# Instala todas as dependências, servirá de base para dev e prod
FROM mcr.microsoft.com/playwright:v1.57.0-jammy AS base
RUN npm install -g bun
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install

# --- Estágio de Desenvolvimento ---
# Usa a base e define o comando de desenvolvimento
FROM base AS development
COPY . .
EXPOSE 3000
CMD ["bun", "--watch", "src/server.ts"]

# --- Estágio de Produção ---
# Constrói a partir da base, mas otimiza para produção
FROM base AS production
COPY . .
# Remove as devDependencies para uma imagem final enxuta
RUN bun install --production
EXPOSE 3000
CMD ["bun", "src/server.ts"]
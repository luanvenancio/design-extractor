# Design Extractor: Bun server, the built UI, SQLite library in /data.
# Node is here for the MCP server (mcp/server.mjs) and the browser is Playwright's Chromium.
FROM mcr.microsoft.com/playwright:v1.57.0-jammy

RUN npm install -g bun
WORKDIR /app

# Dependencies first, so they stay cached until a lockfile changes.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY web/package.json web/bun.lock web/
RUN bun install --cwd web --frozen-lockfile

# The UI is built into public/, which the server serves.
COPY . .
RUN bun run --cwd web build

ENV PORT=3000 DATA_DIR=/data
VOLUME /data
EXPOSE 3000
CMD ["bun", "src/server.ts"]

import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The UI is built into ../public, which the server serves. Run the server (bun src/server.ts)
// and `bun run dev` here: the dev server forwards /api and /ws to it.
const SERVER = process.env.SERVER_URL ?? "http://localhost:3000"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": resolve(import.meta.dirname, "./src") } },
  build: {
    outDir: "../public",
    // public/ also holds uploads of the old UI; only index.html and assets/ are ours
    emptyOutDir: false,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": SERVER,
      "/ws": { target: SERVER, ws: true },
    },
  },
})

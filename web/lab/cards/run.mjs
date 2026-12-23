// THROWAWAY: a server on its own copy of the library (delete and add freely), and the dev server pointed at it.
import { spawn } from "node:child_process"
import { cpSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))
if (!existsSync(root + "data-cards")) cpSync(root + "data", root + "data-cards", { recursive: true, filter: (p) => !p.includes("server.lock") })
const env = { ...process.env, DATA_DIR: "data-cards", PORT: "3222", SERVER_URL: "http://localhost:3222" }
const up = await fetch("http://localhost:3222/api/queue").then(() => true, () => false)
if (!up) spawn("bun", ["src/server.ts"], { cwd: root, env, stdio: "inherit" })
spawn("bun", ["x", "vite", "--port", "5222", "--strictPort", "--open", "/lab/cards/index.html"], { cwd: root + "web", env, stdio: "inherit" })

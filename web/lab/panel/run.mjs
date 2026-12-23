// THROWAWAY: the server on the lab's library copy, and the dev server pointed at it.
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const env = { ...process.env, DATA_DIR: "data-panel", PORT: "3111", SERVER_URL: "http://localhost:3111" }
const up = await fetch("http://localhost:3111/api/queue").then(() => true, () => false)
if (!up) spawn("bun", ["src/server.ts"], { cwd: root, env, stdio: "inherit" })
spawn("bun", ["x", "vite", "--port", "5191", "--strictPort", "--open", "/lab/panel/states.html"], { cwd: root + "web", env, stdio: "inherit" })

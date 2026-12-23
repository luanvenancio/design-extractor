// PROTOTYPE: one command for the library server (port 3100, on a copy of the dev library)
// and the sets prototype (port 5180). From the repo root: bun prototype/sets/run.mjs
import { spawn } from "node:child_process"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "../..")
const run = (cwd, args, env) => spawn(process.execPath, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } })
run(root, ["prototype/sets/server/src/server.ts"], { PORT: "3100", DATA_DIR: "data-dev" })
run(import.meta.dirname, ["--bun", "run", "vite", "--port", "5180", "--strictPort"], { SERVER_URL: "http://localhost:3100" })
console.log("\n  Sets prototype: http://localhost:5180/?variant=A\n")

import path from "path";
import { loadEnv } from "@config/env";
import { backupLibrary } from "@infra/sqlite/backup";

// usage: bun run backup <empty folder>      (copies the library in DATA_DIR; the server may be running)
const destination = process.argv[2];
if (!destination) {
  console.error("usage: bun run backup <empty folder>");
  process.exit(1);
}
await backupLibrary(path.resolve(loadEnv().DATA_DIR), path.resolve(destination));
console.log(`Library copied to ${path.resolve(destination)}`);

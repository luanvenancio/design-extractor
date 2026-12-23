import { Database } from "bun:sqlite";
import path from "path";

/**
 * One server per library folder: a second one would requeue the first one's running jobs.
 * The lock is SQLite's own, on a file of its own, so it goes with the process however that ends.
 * Returns what releases it.
 */
export const lockLibrary = (dataDir: string): (() => void) => {
  const lock = new Database(path.join(dataDir, "server.lock"));
  try {
    lock.run("PRAGMA locking_mode = EXCLUSIVE");
    lock.run("BEGIN EXCLUSIVE");
    lock.run("COMMIT");
  } catch (cause) {
    lock.close();
    throw new Error(`The library in ${dataDir} is already open in another server`, { cause });
  }
  return () => lock.close();
};

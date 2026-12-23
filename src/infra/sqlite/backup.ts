import { Database } from "bun:sqlite";
import { promises as fs } from "fs";
import path from "path";

/**
 * A copy of a library that may be in use. The database is copied as one consistent snapshot, then the
 * blobs: they are never changed, so all that the snapshot names are there (a capture deleted meanwhile
 * can lose its files). Derived pictures are left out; they are made again when asked for.
 */
export const backupLibrary = async (dataDir: string, destination: string): Promise<void> => {
  const source = path.join(dataDir, "library.db");
  await fs.access(source);
  await fs.mkdir(destination, { recursive: true });
  if ((await fs.readdir(destination)).length) throw new Error(`The backup folder ${destination} is not empty`);

  const db = new Database(source);
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("VACUUM INTO ?", [path.join(destination, "library.db")]);
  } finally {
    db.close();
  }
  await fs.cp(path.join(dataDir, "blobs"), path.join(destination, "blobs"), {
    recursive: true,
    filter: (file) => !file.endsWith(".tmp"),
  }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  });
};

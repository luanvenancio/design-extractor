import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

/**
 * Content-addressable blob storage (ADR-3). A blob's name IS the sha256 of
 * its bytes, so identical screenshots/DOM dumps across recaptures are
 * stored once automatically — dedup falls out of the naming scheme, no
 * extra bookkeeping needed.
 */
export interface BlobStore {
  readonly put: (bytes: Uint8Array, extension: string) => Promise<string>;
  readonly get: (hash: string) => Promise<Buffer>;
  readonly has: (hash: string) => Promise<boolean>;
  readonly pathFor: (hash: string) => string;
}

const hashOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export const createFileBlobStore = (baseDir: string): BlobStore => {
  const pathFor = (hash: string): string => {
    const [ext, digest] = hash.split(":", 2) as [string, string];
    return path.join(baseDir, digest.slice(0, 2), `${digest}.${ext}`);
  };

  return {
    pathFor,
    has: async (hash) => {
      try {
        await fs.access(pathFor(hash));
        return true;
      } catch {
        return false;
      }
    },
    put: async (bytes, extension) => {
      const digest = hashOf(bytes);
      const hash = `${extension}:${digest}`;
      const filePath = pathFor(hash);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      // Content-addressed: if it's already there, the bytes are identical
      // by construction (same hash), so re-writing would be wasted IO.
      try {
        await fs.access(filePath);
      } catch {
        await fs.writeFile(filePath, bytes);
      }
      return hash;
    },
    get: async (hash) => fs.readFile(pathFor(hash)),
  };
};

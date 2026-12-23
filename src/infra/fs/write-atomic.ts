import { randomUUID } from "crypto";
import { promises as fs } from "fs";

/** The file appears whole or not at all: written under a temporary name, then renamed. */
export const writeFileAtomic = async (file: string, bytes: Uint8Array): Promise<void> => {
  const partial = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(partial, bytes, { flush: true });
    await fs.rename(partial, file);
  } finally {
    await fs.rm(partial, { force: true });
  }
};

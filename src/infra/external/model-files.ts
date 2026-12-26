import { createHash, type Hash } from "crypto";
import { createReadStream, existsSync, promises as fs, statSync } from "fs";
import path from "path";

/** One file of a model, pinned: the same bytes on every machine, whatever is published later. */
export interface ModelFile {
  /** Where it goes under the models folder, which is where Transformers.js looks for it. */
  readonly path: string;
  readonly url: string;
  readonly size: number;
  readonly sha256: string;
}

const from = (model: string, revision: string, files: readonly (readonly [string, number, string])[]): ModelFile[] =>
  files.map(([file, size, sha256]) => ({ path: `${model}/${file}`, url: `https://huggingface.co/${model}/resolve/${revision}/${file}`, size, sha256 }));

/**
 * The compressed models: 8-bit for text, 4-bit for pictures. On 30 searches over 84 pages (26 Dec) they
 * found as much as the full ones (16 in the first five), at 197 MB instead of about 900.
 * Changing a file here means a new producer name or version in producers.ts and sections.ts.
 */
export const MODEL_FILES: readonly ModelFile[] = [
  ...from("Xenova/all-MiniLM-L6-v2", "751bff37182d3f1213fa05d7196b954e230abad9", [
    ["config.json", 650, "7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7"],
    ["tokenizer.json", 711661, "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0"],
    ["tokenizer_config.json", 366, "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3"],
    ["onnx/model_int8.onnx", 22972370, "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1"],
  ]),
  ...from("Xenova/siglip-base-patch16-224", "4649052661e53c7000355844105f8a1792088239", [
    ["config.json", 457, "e6de71291f181b0b81adc93098787bb4597a79dc18f59737feda8f41671fb6a2"],
    ["preprocessor_config.json", 368, "21ee046a8a52a65e5f9c177bf840bfb39ea66c9c54cf2760630efd58e0a3ec80"],
    ["tokenizer.json", 2398744, "4a17c975210be5ab4c36b47d8dae4eefb866dbfb1e676e394aad85dc30a3ae08"],
    ["tokenizer_config.json", 739, "9a38d3c6b5e26fe5dcc607eda95e38d78d30d9291835bb9e8116e8174c1d4ba2"],
    ["onnx/text_model_int8.onnx", 110982746, "9cb5102160e2a2b90c0a999ed6c2b4090865c9d5aa08f09cd10993ad9b38bd5f"],
    ["onnx/vision_model_q4.onnx", 63262114, "ffb4672d02e3e5995f1cb3bf7308c459017014b11a4b129b2762c6872ffb2524"],
  ]),
];

/** Bytes here, bytes in all. */
export type OnBytes = (done: number, total: number) => void;

/** The files of the models and how to get them; what `makeModels` needs to know about both. */
export interface ModelFiles {
  /** Every file is here and complete. */
  readonly present: () => boolean;
  /** Bytes already here, a file cut off half way included. */
  readonly progress: () => { done: number; total: number };
  /** Gets what is missing, carrying on from where an earlier attempt stopped. Rejects when it cannot. */
  readonly get: (onBytes: OnBytes) => Promise<void>;
}

type Options = {
  readonly files?: readonly ModelFile[];
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Waits between attempts that got nothing; an attempt that got something starts them over. */
  readonly waits?: readonly number[];
  /** A connection that sends nothing for this long is given up on. */
  readonly stallMs?: number;
};

const sizeOf = (file: string) => (existsSync(file) ? statSync(file).size : 0);

/** The bytes do not add up to the file that was asked for: starting again is the only way on. */
class WrongFile extends Error {}

export const makeModelFiles = (dir: string, options: Options = {}): ModelFiles => {
  const files = options.files ?? MODEL_FILES;
  const request = options.fetch ?? fetch;
  const waits = options.waits ?? [1000, 2000, 4000, 8000, 16000];
  const stallMs = options.stallMs ?? 30_000;
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const at = (f: ModelFile) => path.join(dir, f.path);
  // a file gets its real name only once its checksum is right, so its name and size say it is complete
  const complete = (f: ModelFile) => sizeOf(at(f)) === f.size;
  const here = (f: ModelFile) => (complete(f) ? f.size : Math.min(f.size, sizeOf(`${at(f)}.part`)));
  const progress = () => ({ done: files.reduce((sum, f) => sum + here(f), 0), total });

  const hashSoFar = async (part: string): Promise<Hash> => {
    const hash = createHash("sha256");
    if (existsSync(part)) for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer);
    return hash;
  };

  /** One connection for one file. */
  const attempt = async (f: ModelFile, onChunk: (bytes: number) => void) => {
    const part = `${at(f)}.part`;
    await fs.mkdir(path.dirname(part), { recursive: true });
    if (sizeOf(part) > f.size) await fs.rm(part);
    let have = sizeOf(part);
    let hash = await hashSoFar(part);
    if (have < f.size) {
      const stop = new AbortController();
      let stalled = setTimeout(() => stop.abort(), stallMs);
      try {
        const res = await request(f.url, { signal: stop.signal, ...(have ? { headers: { range: `bytes=${have}-` } } : {}) });
        if (!res.ok || !res.body) throw new Error(`${f.url} answered ${res.status}`);
        // the server sent the whole file instead of the rest of it
        if (have && res.status !== 206) {
          have = 0;
          hash = createHash("sha256");
          await fs.rm(part);
        }
        const out = await fs.open(part, "a");
        try {
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
            clearTimeout(stalled);
            stalled = setTimeout(() => stop.abort(), stallMs);
            await out.write(chunk);
            hash.update(chunk);
            have += chunk.length;
            onChunk(chunk.length);
            if (have > f.size) break;
          }
        } finally {
          await out.close();
        }
      } finally {
        clearTimeout(stalled);
      }
    }
    if (have < f.size) throw new Error(`${f.url} ended after ${have} of ${f.size} bytes`);
    if (have > f.size || hash.digest("hex") !== f.sha256) {
      await fs.rm(part, { force: true });
      throw new WrongFile(`${f.url} is not the expected file`);
    }
    await fs.rename(part, at(f));
  };

  const get = async (onBytes: OnBytes) => {
    for (const f of files) {
      let failures = 0;
      while (!complete(f)) {
        let received = 0;
        const before = progress().done;
        onBytes(before, total);
        try {
          await attempt(f, (bytes) => {
            received += bytes;
            onBytes(Math.min(total, before + received), total);
          });
        } catch (error) {
          failures = received && !(error instanceof WrongFile) ? 0 : failures + 1;
          const wait = waits[Math.max(0, failures - 1)];
          if (failures > waits.length || wait === undefined) throw error;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
      }
    }
    onBytes(total, total);
  };

  return { present: () => files.every(complete), progress, get };
};

import { Effect } from "effect";
import sharp from "sharp";
import { EnrichmentFailed } from "@core/errors/domain";
import { PAGE_TYPES, type PageType } from "@core/domain/capture";
import type { BlobStore } from "@infra/sqlite/blob-store";
import type { EnrichmentProducer } from "./reprocess";

/**
 * Optional labels from a local vision model (Gemma, through Ollama). Off by default and never run at search
 * time: it is a batch step (`bun src/cli/reprocess.ts --gemma`) that adds one more versioned "visual_tags"
 * enrichment per capture. If no Ollama answers, or the model is not pulled, nothing happens and nothing is reported.
 * Everything else works without it. The product never installs Ollama or pulls a model.
 */

export const DEFAULT_OLLAMA_URL = "http://localhost:11434";
/** The 4B model fits an 8 GB graphics card beside a browser; the 12B does not. */
export const DEFAULT_OLLAMA_MODEL = "gemma3:4b";

/** The only tags the model may choose from. Anything else it says is dropped. */
export const GEMMA_TAG_LIST = [
  "minimalist",
  "corporate",
  "playful",
  "dark theme",
  "light theme",
  "colorful",
  "monochrome",
  "gradient",
  "illustration",
  "photography",
  "3d",
  "dense",
  "airy",
  "serif typography",
  "retro",
  "grid layout",
] as const;

export interface GemmaLabelsPayload {
  /** Same shape as the other "visual_tags" producers, so the search index reads it unchanged. */
  readonly tags: string[];
  /** The model's reading of the page type; kept for comparison, the search facets still use the DOM-based type. */
  readonly pageType: PageType | null;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const PROMPT = [
  "You label a screenshot of the top of a web page for a design library.",
  `pageType: one of ${PAGE_TYPES.join(", ")}.`,
  `tags: zero to five of ${GEMMA_TAG_LIST.join(", ")}.`,
  "Answer with JSON only, using only those words.",
].join("\n");

/** Names of the models Ollama has pulled, or null when no Ollama answers within the timeout. */
export const listOllamaModels = async (
  baseUrl: string = DEFAULT_OLLAMA_URL,
  fetchFn: Fetch = fetch,
  timeoutMs = 1000,
): Promise<string[] | null> => {
  try {
    const res = await fetchFn(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
};

/** Keeps only words from the closed lists; a page type outside PAGE_TYPES becomes null. */
export const parseLabels = (content: string): GemmaLabelsPayload => {
  const raw = JSON.parse(content) as { pageType?: unknown; tags?: unknown };
  const allowedTags = new Set<string>(GEMMA_TAG_LIST);
  const tags = Array.isArray(raw.tags)
    ? [...new Set(raw.tags.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase().trim()))].filter((t) =>
        allowedTags.has(t),
      )
    : [];
  const pageType = (PAGE_TYPES as readonly unknown[]).includes(raw.pageType) ? (raw.pageType as PageType) : null;
  return { tags, pageType };
};

/** The top of the screenshot as the model sees it: a square as wide as the page, 896 px (what Gemma 3 takes). */
const topSquareBase64 = async (file: string): Promise<string> => {
  const { width, height } = await sharp(file).metadata();
  const jpeg = await sharp(file)
    .extract({ left: 0, top: 0, width: width!, height: Math.min(width!, height!) })
    .resize(896, 896, { fit: "cover", position: "top" })
    .jpeg({ quality: 85 })
    .toBuffer();
  return jpeg.toString("base64");
};

export const gemmaLabelsProducer = (
  blobs: BlobStore,
  options: { readonly baseUrl?: string; readonly model?: string; readonly fetchFn?: Fetch } = {},
): EnrichmentProducer<GemmaLabelsPayload> => {
  const baseUrl = options.baseUrl ?? DEFAULT_OLLAMA_URL;
  const model = options.model ?? DEFAULT_OLLAMA_MODEL;
  const fetchFn = options.fetchFn ?? fetch;
  return {
    kind: "visual_tags",
    producer: `ollama:${model}`,
    // bump when PROMPT or the lists change: old rows stay, the new ones are added beside them
    producerVersion: "v1",
    compute: (capture) =>
      Effect.tryPromise({
        catch: (cause) => new EnrichmentFailed({ kind: "visual_tags", cause }),
        try: async (signal) => {
      const res = await fetchFn(`${baseUrl}/api/chat`, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          options: { temperature: 0 },
          format: {
            type: "object",
            properties: {
              pageType: { type: "string", enum: [...PAGE_TYPES] },
              tags: { type: "array", items: { type: "string", enum: [...GEMMA_TAG_LIST] } },
            },
            required: ["pageType", "tags"],
          },
          messages: [{ role: "user", content: PROMPT, images: [await topSquareBase64(blobs.pathFor(capture.screenshot_asset))] }],
        }),
      });
      if (!res.ok) throw new Error(`ollama answered ${res.status} for ${capture.id}`);
      const body = (await res.json()) as { message?: { content?: string } };
      return parseLabels(body.message?.content ?? "{}");
        },
      }),
  };
};

/**
 * The producer when an Ollama is running and has the model; null otherwise, so the caller skips the step without a word.
 * The CLI reads `GEMMA_MODEL` and `OLLAMA_URL` to choose another model or address.
 */
export const gemmaLabelsProducerIfAvailable = async (
  blobs: BlobStore,
  options: { readonly baseUrl?: string; readonly model?: string; readonly fetchFn?: Fetch } = {},
): Promise<EnrichmentProducer<GemmaLabelsPayload> | null> => {
  const baseUrl = options.baseUrl ?? DEFAULT_OLLAMA_URL;
  const model = options.model ?? DEFAULT_OLLAMA_MODEL;
  const models = await listOllamaModels(baseUrl, options.fetchFn);
  // the model must be pulled under exactly this name (Ollama lists "gemma3:4b"); we never pull it
  if (!models || !models.includes(model)) return null;
  return gemmaLabelsProducer(blobs, { ...options, baseUrl, model });
};

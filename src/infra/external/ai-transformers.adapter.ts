import sharp from "sharp"
import type { pipeline } from "@huggingface/transformers"
import { ok, err, Result } from "@shared/result"
import type { IAIService } from "@core/domain/ports"
import type { AiError } from "@core/errors/domain"

/** The image model whose vectors the "visual" index holds. Changing it means a new producer name in producers.ts. */
export const VISUAL_MODEL = "Xenova/siglip-base-patch16-224"

/** The square the image model sees: the top of the page, as wide as the page, scaled to this many pixels. */
const VISUAL_INPUT_SIZE = 448

const normalize = (values: ArrayLike<number>): number[] => {
  let sum = 0
  for (let i = 0; i < values.length; i++) sum += values[i]! * values[i]!
  const norm = Math.sqrt(sum) || 1
  return Array.from({ length: values.length }, (_, i) => +(values[i]! / norm).toFixed(5))
}

const FP32 = { dtype: "fp32" } as const

const missing = (model: string): Result<never, AiError> =>
  err({ type: 'ServiceDegraded', component: 'AI', message: `The ${model} model is not loaded` })

type Towers = { tokenizer: any; processor: any; text: any; vision: any; RawImage: any }

export class TransformersAIAdapter implements IAIService {
  /** The image model is loaded the first time it is used, so text search does not wait for it. */
  private towers: Promise<Towers> | null = null

  private constructor(
    private readonly extractor: any,
    private readonly classifier: any
  ) {}

  /** Each model loads on its own: one broken download does not take the others with it. */
  static async init(load?: typeof pipeline): Promise<Result<TransformersAIAdapter, AiError>> {
    try {
      // loaded here, not at the top of the file: the package pulls in native code that may be missing,
      // and that must degrade search to words, not stop the server from starting
      const run: any = load ?? (await import("@huggingface/transformers")).pipeline
      const [extractor, classifier] = await Promise.allSettled([
        run("feature-extraction", "Xenova/all-MiniLM-L6-v2", FP32),
        run("zero-shot-image-classification", "Xenova/clip-vit-base-patch32", FP32)
      ])
      if (extractor.status === "rejected" && classifier.status === "rejected") throw extractor.reason
      const loaded = (model: PromiseSettledResult<unknown>) => (model.status === "fulfilled" ? model.value : null)
      return ok(new TransformersAIAdapter(loaded(extractor), loaded(classifier)))
    } catch (e) {
      return err({ type: 'ModelLoadFailed', modelId: 'multiple', cause: e })
    }
  }

  private loadTowers(): Promise<Towers> {
    this.towers ??= (async () => {
      const hf = await import("@huggingface/transformers")
      const [tokenizer, processor, text, vision] = await Promise.all([
        hf.AutoTokenizer.from_pretrained(VISUAL_MODEL),
        hf.AutoProcessor.from_pretrained(VISUAL_MODEL),
        hf.SiglipTextModel.from_pretrained(VISUAL_MODEL, FP32),
        hf.SiglipVisionModel.from_pretrained(VISUAL_MODEL, FP32)
      ])
      return { tokenizer, processor, text, vision, RawImage: hf.RawImage }
    })().catch((e) => {
      this.towers = null // try again on the next use
      throw e
    })
    return this.towers
  }

  async generateEmbedding(text: string): Promise<Result<number[], AiError>> {
    if (!this.extractor) return missing("text embedding")
    try {
      const output = await this.extractor(text, { pooling: "mean", normalize: true })
      return ok(Array.from(output.data as number[]))
    } catch (e) {
      return err({
        type: 'InferenceFailed',
        task: 'embedding',
        input: text.slice(0, 100),
        cause: e
      })
    }
  }

  /** The top of the screenshot, as the image model's vector (unit length). */
  async embedImage(imagePath: string): Promise<Result<number[], AiError>> {
    try {
      const { processor, vision, RawImage } = await this.loadTowers()
      const { width, height } = await sharp(imagePath).metadata()
      const { data } = await sharp(imagePath)
        .extract({ left: 0, top: 0, width: width!, height: Math.min(width!, height!) })
        .resize(VISUAL_INPUT_SIZE, VISUAL_INPUT_SIZE, { fit: "cover", position: "top" })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      const image = new RawImage(new Uint8ClampedArray(data), VISUAL_INPUT_SIZE, VISUAL_INPUT_SIZE, 3)
      const out = await vision(await processor([image]))
      return ok(normalize(out.pooler_output.data))
    } catch (e) {
      return err({ type: 'InferenceFailed', task: 'image-embedding', input: imagePath, cause: e })
    }
  }

  /** A sentence in the image model's space, to be compared with embedImage vectors. */
  async embedTextForImages(text: string): Promise<Result<number[], AiError>> {
    try {
      const { tokenizer, text: model } = await this.loadTowers()
      const out = await model(tokenizer([text], { padding: "max_length", truncation: true }))
      return ok(normalize(out.pooler_output.data))
    } catch (e) {
      return err({ type: 'InferenceFailed', task: 'embedding', input: text.slice(0, 100), cause: e })
    }
  }

  async classifyImage(imagePath: string, threshold = 0.8): Promise<Result<string[], AiError>> {
    if (!this.classifier) return missing("classification")
    const CANDIDATE_LABELS = ["minimalist", "corporate", "playful", "dark theme"]
    try {
      const output = await this.classifier(imagePath, CANDIDATE_LABELS)
      const labels = (output as Array<{score: number, label: string}>)
        .filter((r) => r.score > threshold)
        .map((r) => r.label)
      return ok(labels)
    } catch (e) {
      return err({
        type: 'InferenceFailed',
        task: 'classification',
        input: imagePath,
        cause: e
      })
    }
  }
}

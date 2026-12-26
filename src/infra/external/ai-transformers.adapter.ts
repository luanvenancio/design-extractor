import sharp from "sharp"
import type { pipeline } from "@huggingface/transformers"
import { ModelLoadFailed } from "@core/errors/domain"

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

/** Which of a model's published weights are used; the files are listed in model-files.ts. */
const TEXT = { dtype: "int8", local_files_only: true } as const
const PICTURES = { dtype: "q4", local_files_only: true } as const
const LOCAL = { local_files_only: true } as const

type Towers = { tokenizer: any; processor: any; text: any; vision: any; RawImage: any }

/** Transformers.js as plain promises that throw; `makeModels` turns them into the Models service. */
export class TransformersAIAdapter {
  /** The image model is loaded the first time it is used, so text search does not wait for it. */
  private towers: Promise<Towers> | null = null

  private constructor(private readonly extractor: any) {}

  /** `dir` holds the models' files: nothing is downloaded from here. */
  static async init(dir: string, load?: typeof pipeline): Promise<TransformersAIAdapter> {
    try {
      // loaded here, not at the top of the file: the package pulls in native code that may be missing,
      // and that must degrade search to words, not stop the server from starting
      let run: any = load
      if (!run) {
        const hf = await import("@huggingface/transformers")
        hf.env.localModelPath = dir
        hf.env.allowRemoteModels = false
        run = hf.pipeline
      }
      return new TransformersAIAdapter(await run("feature-extraction", "Xenova/all-MiniLM-L6-v2", TEXT))
    } catch (cause) {
      throw new ModelLoadFailed({ cause })
    }
  }

  private loadTowers(): Promise<Towers> {
    this.towers ??= (async () => {
      const hf = await import("@huggingface/transformers")
      const [tokenizer, processor, text, vision] = await Promise.all([
        hf.AutoTokenizer.from_pretrained(VISUAL_MODEL, LOCAL),
        hf.AutoProcessor.from_pretrained(VISUAL_MODEL, LOCAL),
        hf.SiglipTextModel.from_pretrained(VISUAL_MODEL, TEXT),
        hf.SiglipVisionModel.from_pretrained(VISUAL_MODEL, PICTURES)
      ])
      return { tokenizer, processor, text, vision, RawImage: hf.RawImage }
    })().catch((e) => {
      this.towers = null // try again on the next use
      throw e
    })
    return this.towers
  }

  async generateEmbedding(text: string): Promise<number[]> {
    const output = await this.extractor(text, { pooling: "mean", normalize: true })
    return Array.from(output.data as number[])
  }

  /** The top of the screenshot, as the image model's vector (unit length). */
  async embedImage(imagePath: string): Promise<number[]> {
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
    return normalize(out.pooler_output.data)
  }

  /** A sentence in the image model's space, to be compared with embedImage vectors. */
  async embedTextForImages(text: string): Promise<number[]> {
    const { tokenizer, text: model } = await this.loadTowers()
    const out = await model(tokenizer([text], { padding: "max_length", truncation: true }))
    return normalize(out.pooler_output.data)
  }
}

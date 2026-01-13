import { pipeline } from "@xenova/transformers";

export class AIService {
  private static instance: any = null;

  static async getInstance() {
    if (!this.instance) {
      console.log("Loading AI Model (this happens only once)...");
      this.instance = await pipeline(
        "feature-extraction",
        "Xenova/all-MiniLM-L6-v2"
      );
    }
    return this.instance;
  }

  static async generateEmbedding(text: string): Promise<number[]> {
    const extractor = await this.getInstance();
    const output = await extractor(text, { pooling: "mean", normalize: true });
    return Array.from(output.data);
  }
}

export class VisionService {
  private static imageClassifier: any = null;
  private static readonly CANDIDATE_LABELS = [
    "minimalist",
    "brutalist",
    "corporate",
    "playful",
    "dark theme",
    "light theme",
    "editorial",
    "vintage",
    "futuristic",
    "data-heavy",
    "artistic",
    "portfolio",
    "e-commerce",
  ];

  private static async getClassifier() {
    if (!this.imageClassifier) {
      this.imageClassifier = await pipeline(
        "zero-shot-image-classification",
        "Xenova/clip-vit-base-patch32"
      );
    }
    return this.imageClassifier;
  }

  static async classifyImage(
    imagePath: string,
    threshold = 0.8
  ): Promise<string[]> {
    const classifier = await this.getClassifier();
    const output = await classifier(imagePath, this.CANDIDATE_LABELS);

    return output
      .filter(
        (result: { score: number; label: string }) => result.score > threshold
      )
      .map((result: { score: number; label: string }) => result.label);
  }
}

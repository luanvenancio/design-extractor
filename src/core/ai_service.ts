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

import { AIService } from "../core/ai_service";
import { SiteRepository } from "../db/repositories/site-repository";

export class SearchService {
  private siteRepository: SiteRepository;

  constructor(dependencies: { siteRepository: SiteRepository }) {
    this.siteRepository = dependencies.siteRepository;
  }

  async performSearch(query: string) {
    const queryVector = await AIService.generateEmbedding(query);
    const results = await this.siteRepository.searchByVector(
      queryVector,
      0.25,
      10
    );
    return results;
  }
}

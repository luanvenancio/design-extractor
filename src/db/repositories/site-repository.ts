import { db } from "../connection";
import { sites } from "../schema";
import { sql } from "drizzle-orm";

export type SearchResultItem = {
  id: string;
  url: string;
  title: string;
  designDescription: string | null;
  image: string;
  similarity: number;
};

export class SiteRepository {
  async searchByVector(
    vector: number[],
    threshold: number,
    limit: number
  ): Promise<SearchResultItem[]> {
    const similarity = sql<number>`1 - (${sites.embedding} <=> ${JSON.stringify(
      vector
    )})`;

    const results = await db
      .select({
        id: sites.id,
        url: sites.url,
        title: sql<string>`${sites.jsonData}->'meta'->>'title'`,
        designDescription: sites.designDescription,
        image: sql<string>`${sites.jsonData}->>'screenshotPath'`,
        video: sql<string>`${sites.jsonData}->>'videoPath'`,
        similarity: similarity,
      })
      .from(sites)
      .where(sql`${similarity} > ${threshold}`)
      .orderBy((t) => sql`${t.similarity} DESC`)
      .limit(limit);

    return results;
  }
}

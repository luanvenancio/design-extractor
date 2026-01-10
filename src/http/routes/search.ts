import { Hono } from "hono";
import { SearchRouteQuerySchema } from "../../domain/schema";
import { container } from "../../container";

const searchRoute = new Hono();
const searchService = container.searchService;

searchRoute.get("/", async (c) => {
  const queryParams = c.req.query();
  const parsed = SearchRouteQuerySchema.safeParse(queryParams);

  if (!parsed.success) {
    return c.json(
      {
        error: "Invalid query parameters",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const start = performance.now();

    const results = await searchService.performSearch(parsed.data.q);
    const duration = (performance.now() - start).toFixed(2);

    return c.json({
      meta: { count: results.length, time_ms: duration },
      data: results,
    });
  } catch (error) {
    console.error("[Search Error]", error);
    return c.json({ error: "Search failed", details: String(error) }, 500);
  }
});

export { searchRoute };

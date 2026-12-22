# Search

How search finds captures (25 Oct 2026). Code in `src/infra/search/`, `src/app/usecases/search-library.usecase.ts`.

## What a query becomes

1. **Understood** (`interpret-query.ts`, a fixed table, no model). `dark`/`light`/`mixed` filter the colour bucket;
   `docs saas ecommerce editorial portfolio` (and `documentation store shop blog news`) the page type; `serif sans mono` the
   heading font's style; a colour name or `#hex` the palette; a font name the library uses (`inter`, `mona sans`) the fonts;
   `blocked` brings block pages back. What is left is searched as words. The result is returned as `meta.interpreted`
   (`text`, the filters, and `rules`, one sentence per rule that fired).
2. **Words** (FTS5): title, description, tags, address and host, font names and style, page type and bucket, the site's own description.
   Visible page text is not searched: the stored snapshot does not hold it.
3. **Meaning**: the description (MiniLM) and the look of the screenshot (SigLIP, top square of the page), combined with the words.
   A screenshot must reach cosine 0.06 with the sentence to count (`MIN_VISUAL_SCORE`).
4. **Block pages are left out** unless `status=blocked` or the query says `blocked`.
5. Every capture is a hit of its own; versions of one address are never merged.

`GET /api/captures/:id/similar?limit=` returns the captures whose screenshot is closest (cosine of at least 0.6, block pages excluded).

## Indexing

The index is disposable. `openDatabase` re-indexes by itself when it finds an index from an older release;
`bun src/cli/reprocess.ts [dataDir]` adds missing enrichments (including the image vector) and rebuilds it.
Image vectors: enrichment `visual_embedding`, producer `siglip-base-patch16-224`, version `top-square-v1`.
Models are downloaded on first use into `node_modules/@huggingface/transformers/.cache` (about 1.4 GB for the three models).

## Optional labels from a local model (off by default)

`bun src/cli/reprocess.ts [dataDir] --gemma` adds page type and tags (from a closed list) for each capture, through
a local [Ollama](https://ollama.com) at `http://localhost:11434`. It does nothing, silently, if Ollama is not running
or the model is not pulled. The product never installs Ollama or pulls a model; to use it:

```
ollama pull gemma3:4b
bun src/cli/reprocess.ts data --gemma
```

`GEMMA_MODEL` and `OLLAMA_URL` choose another model or address. Rows are `visual_tags` with producer `ollama:<model>`, version `v1`;
the index uses the newest `visual_tags` row of a capture. It is never run at search time or at capture time.
Tested only against a fake HTTP server, not against a real model.

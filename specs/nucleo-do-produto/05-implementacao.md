# Implementação — fatias entregues e o que falta

Todas as fatias abaixo estão testadas (`bun test`: 23 testes, 0 falhas) e tipam limpo
(`npx tsc --noEmit --skipLibCheck`: zero erros nos arquivos tocados). Nenhuma delas está ligada a
`src/server.ts`/`src/worker.ts` ainda — ver "Estado de integração" no fim.

## Fatia A — Domínio e armazenamento

- [src/core/domain/capture.ts](../../src/core/domain/capture.ts) — tipos `Capture`, `Enrichment`, `Annotation` e
  seus payloads.
- [src/infra/sqlite/blob-store.ts](../../src/infra/sqlite/blob-store.ts) — CAS (content-addressable storage) sobre
  arquivo, hash sha256. 3 testes: round-trip, dedup automático por conteúdo idêntico, hashes diferentes para
  conteúdo diferente.
- [src/infra/sqlite/schema.ts](../../src/infra/sqlite/schema.ts) + [db.ts](../../src/infra/sqlite/db.ts) — DDL
  completo (ver 01-schema.md), `bun:sqlite` nativo. 3 testes: tabelas existem, FTS5 funciona, `wipeDisposableIndexes`
  limpa índice sem tocar `captures`.

## Fatia B — Busca híbrida

- [src/infra/search/hybrid-search.ts](../../src/infra/search/hybrid-search.ts) — combina texto (FTS5/bm25),
  vetor (cosseno em JS) e facetas (filtro rígido) numa única lista rankeada (ver 02-indexacao.md). 5 testes:
  ranqueamento por texto isolado, por vetor isolado, faceta como filtro rígido (não score), combinação dos dois
  canais com um lado ausente, e filtro que exclui todos os candidatos.

## Fatia C — Reprocessamento

- [src/infra/search/reprocess.ts](../../src/infra/search/reprocess.ts) — `reprocessEnrichments` (Effect `Stream`,
  concorrência limitada, idempotente, aditivo/versionado) e `rebuildSearchIndex` (reconstrói o índice só a partir de
  `enrichments`). 3 testes, incluindo o cenário completo "apagar tudo e regenerar" (ver 03-reprocessamento.md).
  Dobra como fatia 3 da migração incremental para Effect discutida na sessão anterior.

## Fatia D — Bancada de avaliação

- [eval/](../../eval/) — fixtures, queries, embedding stand-in, script de medição. Ver 04-avaliacao.md para os
  números reais e as ressalvas honestas sobre o que eles provam e não provam.

## Fatia já entregue em sessão anterior, sem mudança aqui

- [src/infra/external/capture-resilience.ts](../../src/infra/external/capture-resilience.ts) e
  [browser-resource.ts](../../src/infra/external/browser-resource.ts) — fatia 1 da migração Effect (retry/timeout/
  Scope na captura via Playwright). Segue funcionando, 8 testes, não tocado nesta rodada.

## Estado de integração — o que ainda NÃO está ligado

- `src/server.ts`/`src/worker.ts` continuam apontando para a estrutura antiga (Postgres/Drizzle/BullMQ/Redis) e
  para os dois arquivos quebrados já documentados em `00-sessao.md` — nada disso foi tocado nesta sessão.
- **Feito:** [capture-repository.ts](../../src/infra/sqlite/capture-repository.ts) grava screenshot e snapshot
  no CAS, uma linha em `captures` e o enrichment `signals` (1 teste). Falta só chamá-lo no usecase de captura
  no lugar de `repo.save(...)` — depende de migrar `server.ts`/`worker.ts`.
- **Feito:** [producers.ts](../../src/infra/search/producers.ts) — `design_description`, `text_embedding` e
  `visual_tags` lendo só do CAS; os dois últimos usam `TransformersAIAdapter` (via `IAIService`).
- **Feito:** CLI `bun run reprocess [dbPath] [blobDir]` ([src/cli/reprocess.ts](../../src/cli/reprocess.ts)) roda os
  três produtores e `rebuildSearchIndex`. Não testado com os modelos reais (exige download).

## Como rodar tudo

```bash
bun test                  # 23 testes, ~1s, sem rede
bun eval/run-eval.ts       # bancada de avaliação, sem rede
npx tsc --noEmit --skipLibCheck -p tsconfig.json   # typecheck (ignora ruído pré-existente de libs)
```

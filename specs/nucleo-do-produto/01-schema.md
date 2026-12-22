# Schema — núcleo do produto

Implementado em [src/infra/sqlite/schema.ts](../../src/infra/sqlite/schema.ts), tipos de domínio em
[src/core/domain/capture.ts](../../src/core/domain/capture.ts). SQLite via `bun:sqlite` (nativo do Bun,
zero dependência nova), por ADR-3.

Três camadas físicas, cada uma numa tabela diferente, para que "apagar tudo que foi gerado por modelo e
regenerar" seja literalmente `DELETE FROM enrichments` (ou `DELETE FROM search_fts/search_vectors/search_facets`)
seguido de rodar o pipeline de novo — nunca um `UPDATE` cirúrgico em cima do original.

## Camada 1 — `captures` (original, imutável)

| Campo | Raciocínio |
|---|---|
| `id` | Identifica esta captura específica (uma URL, um instante). Não é o mesmo que "este site" — várias capturas podem apontar pra mesma `url`. |
| `url` | URL normalizada (sem tracking params, sem trailing slash, sem `www.` inconsistente). É a chave de agrupamento por "site" ao longo do tempo (ADR-6). Normalizar aqui, na escrita, é a única forma barata — normalizar depois, com registros já inconsistentes no banco, é limpeza manual. |
| `url_raw` | A URL exatamente como foi pedida, antes de normalizar. Existe só para debug/exibição — nunca é usada em `WHERE`. |
| `content_hash` | Hash do `dom_asset` bruto (ADR-6). É o que decide, numa recaptura, se o site mudou de verdade ou se é a mesma coisa de novo — e portanto se vale a pena gastar modelo reprocessando. |
| `captured_at` | Unix ms. Ordena o histórico por URL. |
| `status` | `complete \| partial \| blocked` (ADR-7). Nunca um booleano — a linha entre "deu certo" e "deu errado" tem um meio-termo real (recurso que não carregou mas a página renderizou). |
| `degraded_reasons` | JSON de strings (`["FontsNotReady", "ResourceLoadFailed:img#hero"]`). Vazio = captura limpa. É a lista que uma fila de reprocessamento consulta pra saber o que vale a pena tentar de novo. |
| `screenshot_asset` | Referência CAS (hash do arquivo) para o PNG. Nunca o arquivo em si na linha — arquivos grandes vivem em disco, endereçados por conteúdo (`src/infra/sqlite/blob-store.ts`). |
| `video_asset` | Igual, mas opcional — um vídeo que falhou não invalida a captura. |
| `dom_asset` | Referência CAS para o DOM serializado + CSS computado (ADR-2). É o material bruto do qual **todo o resto derivado** é recalculável — sinais, paleta, embeddings, tags. Perder isso é perder a possibilidade de regenerar qualquer coisa nova sem recapturar o site (que pode já não existir mais daquele jeito). |
| `regions_json` | Lista de regiões nomeadas com bounding box e caminho de DOM (ADR-1: nav/hero/checkout/footer/...). Guardado como JSON dentro de `captures` porque hoje é lido sempre junto com a captura inteira; se busca por região virar um recurso de primeira classe, isso migra pra tabela própria — decisão adiada de propósito, não esquecida. |

Índices: `(url, captured_at DESC)` para "histórico deste site"; `(url, content_hash)` para checar duplicata antes de inserir.

## Camada 2 — `enrichments` (derivado, versionado, aditivo)

Chave primária composta `(capture_id, kind, producer, producer_version)` — **nunca `UPDATE`, só `INSERT`**. Trocar de
modelo nunca apaga o resultado do modelo anterior; os dois ficam consultáveis lado a lado até que `rebuildSearchIndex`
escolha um vencedor (o mais recente, hoje — configurável por `kind` se precisar).

| Campo | Raciocínio |
|---|---|
| `capture_id` | Aponta para o original imutável. Nunca para outro enrichment — enrichments não dependem uns dos outros no schema (mesmo que na prática `design_description` dependa de `signals` ter rodado antes; essa dependência vive no código do pipeline, não no banco). |
| `kind` | Um dos 7 tipos em `EnrichmentKind`: `signals`, `design_description`, `text_embedding`, `visual_embedding`, `visual_tags`, `color_palette`, `layout_metrics`. |
| `producer` / `producer_version` | Identifica o modelo/heurística exatos que geraram a linha (`"minilm-l6-v2"`/`"v1"`, `"rule-based"`/`"v1"`). É o que permite `WHERE producer_version != 'v2'` para achar tudo que precisa reprocessar quando um modelo muda. |
| `created_at` | Quando essa versão específica foi calculada. |
| `payload_json` | O resultado em si, com forma diferente por `kind` (ver os tipos `SignalsPayload`, `EmbeddingPayload` etc. em `capture.ts`). |

## Camada 3 — `annotations` (o que eu digito, nunca regenerado)

```
annotations(capture_id, key, value, created_at)  -- PK (capture_id, key)
```

Física e logicamente separada de `enrichments`: nenhum script de reprocessamento, nenhuma regeneração de índice,
nenhuma troca de modelo jamais escreve ou apaga aqui. Uma nota manual ("essa serifa é igual à da Stripe de 2019")
sobrevive a qualquer `DELETE FROM enrichments`.

## Camada 4 — índice de busca (derivado de `enrichments`, 100% descartável)

Três objetos, todos reconstruíveis do zero por [`rebuildSearchIndex`](../../src/infra/search/reprocess.ts) —
provado em teste, ver 03-reprocessamento.md:

- **`search_fts`** — tabela virtual FTS5 (nativa do SQLite, sem extensão) sobre título, descrição, tags e anotações.
- **`search_vectors`** — `(capture_id, kind, producer, vector_json)`. `kind` é `'text'` ou `'visual'` porque um dia
  vão existir dois embeddings por captura (descrição sintetizada vs. screenshot bruto) e a busca híbrida (02) precisa
  poder pedir um ou outro.
- **`search_facets`** — campos estruturados achatados para filtro (`dominant_color_bucket`, `page_type`,
  `density_bucket`, `typography_ratio`), com índice próprio em cada um.

`wipeDisposableIndexes` (em `schema.ts`) apaga só esses três — nunca `captures`, nunca `enrichments`.

## O que ficou de fora deste schema, deliberadamente

- Tabela própria de `regions` (ver acima) — adiada, não esquecida.
- `collections`/`boards` (curadoria manual do usuário em grupos) — natural extensão de `annotations`, não construída
  nesta sessão porque não foi pedida.
- Qualquer coluna calculada a partir de `dom_asset`/`screenshot_asset` que ainda não tem um `EnrichmentKind`
  definido — o enum é fechado de propósito; adicionar um `kind` novo é uma migração de app, não de schema (a coluna
  `payload_json` já aceita qualquer forma).

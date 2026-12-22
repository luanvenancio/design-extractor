# Pipeline de reprocessamento — prova de que o schema aguenta trocar de modelo

Implementado em [src/infra/search/reprocess.ts](../../src/infra/search/reprocess.ts), testado em
`reprocess.test.ts` (3 testes). Usa `Effect`/`Stream` — é a fatia 3 da migração incremental discutida na
sessão sobre Effect-TS (concorrência limitada, desacoplado do caminho de captura ao vivo).

## A garantia que precisa se sustentar

> Trocar o modelo de embedding ou de tagging não pode exigir recapturar os sites.

Isso só é verdade se **nada no reprocessamento lê a URL de novo** — só `captures` (o original imutável, já em
disco) e as tabelas derivadas. `reprocessEnrichments` e `rebuildSearchIndex` nunca importam Playwright, nunca abrem
rede. O teste "rebuildSearchIndex only ever reads from captures/enrichments" simula exatamente o cenário da sua
pergunta: apaga tudo que foi gerado (`DELETE FROM enrichments`), reconstrói o índice (fica vazio, como esperado —
nada pra indexar até reprocessar), e confirma que `captures` nunca foi tocado.

## Como funciona

```ts
reprocessEnrichments(db, {
  kind: "text_embedding",
  producer: "minilm-l6-v2",
  producerVersion: "v2",           // trocou de modelo? isto muda, nada mais
  compute: async (capture) => runNewModel(capture.dom_asset),
})
```

- Lê todas as `captures`.
- Para cada uma, `Stream.mapEffect` com concorrência limitada (padrão 3) chama `compute()`.
- Se já existe uma linha para exatamente esse `(capture_id, kind, producer, producerVersion)`, pula — reprocessar
  com a mesma versão do modelo é idempotente, não duplica nem reprocessa à toa (testado: rodar duas vezes com o
  mesmo produtor produz `{processed: 2, skipped: 0}` e depois `{processed: 0, skipped: 2}`, e `compute()` nunca é
  chamado de novo na segunda rodada).
- Se a versão é nova, insere — **sem apagar a linha da versão antiga** (testado: depois de rodar `v1` e `v2`, as
  duas continuam na tabela, uma por `producer_version`).

`rebuildSearchIndex` então varre `enrichments`, pega a linha mais recente por `(capture_id, kind)`, e repovoa
`search_fts`/`search_vectors`/`search_facets` do zero (depois de um `wipeDisposableIndexes`).

## O que isto prova, concretamente

1. **Apagar tudo que foi gerado por modelo e regenerar** = `DELETE FROM enrichments WHERE kind = ...` (ou tudo) +
   rodar `reprocessEnrichments` de novo com o produtor que você quiser. Testado.
2. **Trocar de modelo sem perder o anterior** = rodar `reprocessEnrichments` com uma `producerVersion` nova; as duas
   ficam consultáveis até `rebuildSearchIndex` escolher uma. Testado.
3. **O índice de busca nunca é fonte de verdade** — ele é 100% função de `enrichments`, que por sua vez é 100%
   função de `captures`. A cadeia de dependência só anda numa direção. Testado.

## O que este pipeline NÃO prova ainda

- Os `compute()` reais (MiniLM de verdade, CLIP de verdade, heurística de paleta de cor de verdade) não foram
  conectados aqui — os testes usam funções fake que retornam payloads fixos. Ligar isto ao
  `TransformersAIAdapter` existente é mecânico (ele já devolve `Result<number[], AiError>` — só precisa de um
  adaptador pequeno para o formato `Promise<TPayload>` que `EnrichmentProducer.compute` espera), mas não foi feito
  nesta sessão.
- Não há CLI/script de linha de comando para disparar isso manualmente ainda (`reprocessEnrichments` e
  `rebuildSearchIndex` são funções de biblioteca, chamadas nos testes e na bancada de avaliação).

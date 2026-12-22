# Estratégia de indexação híbrida

Implementado em [src/infra/search/hybrid-search.ts](../../src/infra/search/hybrid-search.ts), testado em
`hybrid-search.test.ts` (5 testes, incluindo a combinação dos três sinais).

## Os três sinais

1. **Full-text (FTS5 nativo do SQLite)** sobre `title`, `description`, `tags`, `annotations_text` em `search_fts`.
   `bm25(search_fts)` retorna "quanto menor, melhor" (frequentemente negativo) — invertido e normalizado
   min-max dentro do conjunto de candidatos antes de combinar.
2. **Vetorial** sobre `search_vectors`, filtrado por `kind` (`'text'` ou `'visual'`). Implementado como **cosseno em
   JavaScript puro**, não sqlite-vec — ver a nota de decisão abaixo. Também normalizado min-max dentro do pool de
   candidatos.
3. **Facetas estruturadas** sobre `search_facets` (`dominant_color_bucket`, `page_type`, `density_bucket`,
   `typography_ratio`) — **filtro rígido, não sinal pontuado**. Se você pede `dominantColorBucket: "dark"`, um
   resultado claro nunca aparece, não importa quão bem ele pontue nos outros dois canais.

## Como os três se combinam numa query só

```
candidatos_permitidos = facetas ? SELECT capture_id FROM search_facets WHERE <cláusulas> : null (sem filtro)

texto_scores   = texto ? top 50 de search_fts MATCH, bm25 invertido e normalizado 0..1 : {}
vetor_scores   = embedding ? top 50 por similaridade de cosseno, normalizado 0..1        : {}

candidatos = união das chaves de texto_scores e vetor_scores
resultado  = para cada candidato em candidatos ∩ candidatos_permitidos:
               score = peso_texto * texto_scores[id]  (0 se ausente)
                     + peso_vetor * vetor_scores[id]  (0 se ausente)
ordenar por score desc, cortar em limit (padrão 5)
```

Pesos default: `{ text: 0.4, vector: 0.6 }` — favorece vetorial porque é o canal que carrega a busca "difusa"
("aquele clima", ver Prompt 1), mas é parâmetro de `SearchQuery.weights`, não constante.

Um capture que só aparece num dos dois canais (por exemplo, só bate por texto) continua concorrendo — a ausência do
outro canal conta como 0, não como exclusão. Testado explicitamente (`hybrid-search.test.ts`, "combines both
channels").

## Por que cosseno em JavaScript, não sqlite-vec

A ADR-4 já havia identificado sqlite-vec, pgvector e LanceDB como **equivalentes** em qualidade/velocidade na escala
de um usuário só — e pediu para não inventar desempate onde não existe. Na hora de implementar, isso significou:
sqlite-vec exige carregar uma extensão nativa (binário por plataforma, suporte a `loadExtension` variável em
diferentes runtimes) para ganhar exatamente nada de mensurável num acervo de dezenas a poucos milhares de itens —
um brute-force `O(n)` em JavaScript puro roda em menos de 1ms nos 28 fixtures da bancada de avaliação (04). Isso
**confirma** a ADR-4 (ela já dizia que a escolha entre os três motores era irrelevante nessa escala), não a
contradiz — só que agora, tendo implementado, a opção mais simples de verdade ficou clara: nenhuma extensão nenhuma.

Se o acervo um dia crescer o bastante para o brute-force pesar (ADR-4 já registrava esse teto — centenas de milhares
a poucos milhões de itens), a troca é isolada: `vectorCandidates()` em `hybrid-search.ts` é a única função que
precisaria mudar, porque o formato de armazenamento (`vector_json` como array JSON) já é o que sqlite-vec também
consome.

## Ranking — o que ainda é ingênuo, de propósito

- A normalização min-max é por **consulta**, não global — o mesmo score bruto pode virar 1.0 numa busca com poucos
  candidatos e 0.6 noutra com muitos. Isso é aceitável para ranking relativo (o objetivo de uma busca), mas significa
  que scores não são comparáveis entre buscas diferentes.
- `bm25()` do SQLite pondera todas as colunas da FTS5 juntas sem peso configurado — título e descrição contam do
  mesmo jeito hoje. A bancada de avaliação (04) expõe um caso concreto onde isso interfere no resultado de forma
  não-intencional (duas linhas de título ligeiramente diferentes decidem um empate que deveria ser puro).
- Não há re-ranking por diversidade (evitar 5 resultados quase idênticos) nem por recência — ambos ficam para quando
  houver um motivo real (volume) para precisar deles.

# Documentação da sessão — visual-extractor

Registro do que foi tratado, na ordem em que aconteceu. Cada seção linka para onde a decisão foi implementada, quando foi.

## 1. Levantamento inicial

Mapeamento do repositório real (não do README). Achados centrais, com paths:

- Duas gerações de código coexistindo: uma nova (`src/core`, `src/app`, `src/infra`, hexagonal) e uma antiga (deletada no working tree, viva no histórico git).
- `src/infra/http/routes/search.ts` e `src/infra/http/controllers/socket-controller.ts` moram no diretório novo mas importam arquivos da estrutura antiga que não existem mais — o servidor HTTP/WS não compila no estado em que a sessão começou.
- `makeSearchSitesUseCase` (`src/app/usecases/search-sites.usecase.ts`) nunca era chamado por ninguém — pipeline de busca órfão.
- Zero testes automatizados no repositório.

Detalhe completo em [Levantamento/research.md](../Levantamento/research.md).

## 2. Ataque à tese do produto ("capturar para achar depois")

Avaliação honesta de 5 buscas reais candidatas contra o sistema como estava: **0 de 5 acertavam**, e o pior achado não era qualidade de busca — era que a busca não tinha nenhum caminho de código executável (rota quebrada). Concluiu-se que o gargalo real do produto é recuperação (retrieval), não engenharia de pipeline.

Argumento central que se manteve válido pelo resto da sessão: a granularidade de captura (página inteira) estruturalmente não responde a perguntas no nível de componente ("aquele checkout com stepper limpo") — não é bug, é limite de schema. Isso motivou a ADR-1 abaixo.

## 3. ADRs de arquitetura (decisões fechadas antes de qualquer refactor)

Sete decisões, cada uma com opções reais, trade-off, recomendação e custo de reverter. Consolidadas aqui pela primeira vez em arquivo (antes só existiam na conversa):

| ADR | Decisão | Status nesta sessão |
|---|---|---|
| 1 — Unidade de captura | Bundle por página com regiões nomeadas (nav/hero/checkout/footer) | Schema tem o slot (`regions_json`); segmentação real **não implementada** |
| 2 — Fidelidade da captura | Pixels + estrutura completa (DOM + CSS computado) | Schema tem o slot (`dom_asset`); serialização real **não implementada** |
| 3 — Local-first vs serviço | SQLite + arquivos + CAS, no lugar de Postgres+Redis+BullMQ+Docker | **Implementado e validado** — ver 01-schema.md |
| 4 — Onde mora o índice | sqlite-vec/pgvector/LanceDB são equivalentes nessa escala; índice deve ser descartável | **Implementado** com cosseno em JS (mais simples que os três, ver nota abaixo) |
| 5 — Enriquecimento por modelo | Batch assíncrono, desacoplado, versionado, aditivo | **Implementado e testado** — ver 03-reprocessamento.md |
| 6 — Deduplicação e imutabilidade | Hash de conteúdo, captura imutável, histórico por URL | Schema tem o slot (`content_hash`); lógica de "pular se hash igual" **não implementada** |
| 7 — Fronteira de erro | Status de 3 estados (`complete`/`partial`/`blocked`) + `degraded_reasons` | Schema tem os campos; nenhum teste com captura parcial real ainda |

**Nenhuma das 7 decisões foi invalidada pela implementação.** A única correção real foi de detalhe, não de direção: a ADR-4 previa sqlite-vec como opção default; na prática, para a escala de um projeto pessoal, um cosseno em JavaScript puro sobre os vetores (sem extensão nenhuma) é mais simples e igualmente rápido — a própria ADR-4 já previa essa equivalência como um empate, então isto **confirma** a ADR, não a contradiz. Ver 02-indexacao.md.

## 4. Discussão sobre migrar para Effect-TS

Contra-argumentação honesta: migrar para Effect não melhora a qualidade de busca, que é o problema real — veredito registrado como **procrastinação produtiva**, com a ressalva de que é legítima se assumida conscientemente como projeto de aprendizado, com teto de tempo. Estratégia de adoção incremental por fronteira definida (6 fatias), com a fatia 1 implementada nesta sessão:

- [src/infra/external/capture-resilience.ts](../../src/infra/external/capture-resilience.ts) — retry + timeout via `Schedule`/`Effect.timeoutFail`.
- [src/infra/external/browser-resource.ts](../../src/infra/external/browser-resource.ts) — ciclo de vida de recurso via `Scope`/`Effect.acquireRelease`.
- [src/infra/external/playwright-harvester.adapter.ts](../../src/infra/external/playwright-harvester.adapter.ts) — adaptado para usar os dois acima, interface pública inalterada.
- Testados sem rede/browser real via `bun:test` + `TestClock` (8 testes).
- Fatia 3 (Stream para reprocessamento em lote) também entrou em produção nesta sessão — ver 03-reprocessamento.md.

## 5. Pipeline de captura — modos de falha e contrato

Nove modos de falha reais catalogados por frequência (lazy-load, animação/skeleton, fontes, `srcset`, cookie banner, anti-bot, SPA sem estado pronto, `prefers-reduced-motion`, dark mode), cada um com mitigação e custo. Critério de "página estável" definido como sinal composto (rede + fontes + mutação de DOM + animações, com teto duro). Linha ética explícita sobre anti-bot/cookie banners: detectar e respeitar um bloqueio é razoável; construir para especificamente derrotar a intenção declarada de um site de bloquear automação não será implementado.

## 6. Este núcleo (schema, indexação, reprocessamento, avaliação)

Ver os documentos irmãos:
- [01-schema.md](01-schema.md)
- [02-indexacao.md](02-indexacao.md)
- [03-reprocessamento.md](03-reprocessamento.md)
- [04-avaliacao.md](04-avaliacao.md) — **leia a seção "O número está inflado, e por quê" antes de confiar no 100%.**
- [05-implementacao.md](05-implementacao.md)

## O que este núcleo NÃO é

Para não deixar implícito: o código desta sessão vive em módulos novos (`src/core/domain/capture.ts`, `src/infra/sqlite/*`, `src/infra/search/*`, `eval/*`) e **não está conectado** a `src/server.ts`/`src/worker.ts`/à captura real via Playwright. É a fundação de armazenamento/índice/avaliação, testada isoladamente. Ligar isso à captura real (gerar `dom_asset`/`screenshot_asset` de verdade, rodar o `TransformersAIAdapter` de verdade dentro de `reprocessEnrichments`) é o próximo passo, não algo que já aconteceu.

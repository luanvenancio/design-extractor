# Levantamento — visual-extractor (Design Extractor)

Data: 2026-09-12
Escopo: mapear a arquitetura real do repositório, distinguindo o código novo (hexagonal) do código antigo (deletado no working tree, ainda presente no HEAD/git history), e apontar riscos/dívida técnica com paths exatos. Nenhuma mudança de código foi feita ou proposta.

## 0. Contexto de produto (README.md)

`README.md` (raiz do repo) descreve o produto: um backend self-hosted que captura sites (screenshot + vídeo + sinais de DOM), gera uma "design description" textual e um embedding vetorial (384-d, `all-MiniLM-L6-v2`), e permite busca semântica ("minimalist sites with dark themes") via pgvector. Arquitetura pretendida, segundo o README:

- API leve (Hono) só valida e enfileira (WebSocket -> BullMQ/Redis).
- Worker separado consome a fila, roda Playwright (Chromium) para captura, extrai sinais, chama `@xenova/transformers` (CLIP para tags visuais, MiniLM para embedding), e persiste em Postgres+pgvector via Drizzle.
- Princípio declarado: "Railway Oriented Programming" — erros como valores, não exceptions, para que falhas em etapas não-críticas (AI tagging, vídeo) não derrubem o job inteiro.

Esse princípio (Result/Railway) é exatamente o que o código novo em `src/shared/result.ts` implementa, o que indica que a estrutura nova é uma reescrita deliberada em direção ao que o README já descrevia — não uma feature nova aleatória.

## 1. Onde a lógica do domínio mora (estrutura atual, arquivos não deletados)

Duas gerações de código coexistem no working tree:

### 1.1 Estrutura NOVA (não deletada, é o alvo da migração)

```
src/app/usecases/analyze-site-design.usecase.ts   — caso de uso principal (pipeline de captura)
src/app/usecases/search-sites.usecase.ts          — caso de uso de busca
src/config/env.ts                                 — validação de env vars com zod
src/core/domain/ports.ts                          — interfaces (ILogger, IHarvester, IAIService, INotifier, ISiteRepository, IQueuePublisher)
src/core/domain/schema.ts                         — zod schemas (WebSocketMessageSchema, SearchRouteQuerySchema)
src/core/domain/types.ts                          — tipos de domínio (SiteSnapshot, SignalProfile, SearchResultItem, ProcessingStage, PipelineError)
src/core/errors/domain.ts                         — union types de erro (HarvestError, AiError, DatabaseError, InfraError, AppError)
src/core/logic/analysis.ts                        — lógica pura (synthesizeDesignDescription)
src/infra/composition-root.ts                     — DI root (parcial — ver riscos)
src/infra/db/connection.ts                        — conexão Drizzle/Postgres
src/infra/db/drizzle-site.repository.ts           — implementação de ISiteRepository
src/infra/db/redis.ts                              — conexão Redis (BullMQ RedisOptions)
src/infra/db/schema.ts                             — schema Drizzle (tabela `sites`)
src/infra/external/ai-transformers.adapter.ts     — implementação de IAIService (Xenova/transformers)
src/infra/external/playwright-harvester.adapter.ts— implementação de IHarvester (Playwright)
src/infra/http/controllers/socket-controller.ts   — controller WS (ver riscos — quebrado)
src/infra/http/routes/search.ts                    — rota Hono de busca (ver riscos — quebrado)
src/infra/logging/pino-logger.adapter.ts          — implementação de ILogger (Pino)
src/infra/queue/bullmq-publisher.adapter.ts       — implementação de IQueuePublisher (BullMQ)
src/infra/queue/redis-notifier.adapter.ts         — implementação de INotifier (Redis pub/sub)
src/services/notification-service.ts              — NotificationService (WS <-> Redis pub/sub) — ver riscos
src/shared/pipe.ts                                 — helper de composição funcional
src/shared/result.ts                               — tipo Result<T,E> e helpers (ok/err/map/flatMap/match/unwrapOrCrash/all)
src/server.ts                                      — entry point HTTP/WS
src/worker.ts                                      — entry point do worker BullMQ
```

Padrão arquitetural: hexagonal/ports-and-adapters. `src/core` é o núcleo (domínio + lógica pura + erros), `src/app` orquestra casos de uso via injeção de dependências (funções `make*` que recebem `deps` tipados pelas interfaces de `core/domain/ports.ts`), `src/infra` contém os adapters concretos (Playwright, Drizzle, Redis, BullMQ, Pino), `src/shared` tem utilitários genéricos (Result, pipe).

Alias de paths configurados em `tsconfig.json` (linhas 21–26): `@core/*`, `@infra/*`, `@app/*`, `@shared/*` — todos usados de forma consistente pelos arquivos novos.

### 1.2 Estrutura ANTIGA (aparece como deletada `D` no `git status`, ainda existe no histórico git)

Arquivos listados no `git status` como deletados (raiz `src/`):
```
src/container.ts
src/core/ai_service.ts
src/core/analysis.ts
src/core/harvester.ts
src/core/logger.ts
src/core/pipeline.ts
src/core/utils.ts
src/db/connection.ts
src/db/redis.ts
src/db/repositories/site-repository.ts
src/db/schema.ts
src/domain/schema.ts
src/domain/types.ts
src/http/controllers/socket-controller.ts
src/http/routes/search.ts
src/jobs/capture-queue.ts
src/services/search-service.ts
```

Isso é uma estrutura em camadas simples (`core/`, `db/`, `domain/`, `http/`, `jobs/`, `services/`, um `container.ts` central de DI) sem separação ports/adapters. Exemplo lido do HEAD: `git show HEAD:src/services/search-service.ts` — uma classe `SearchService` que importa diretamente `AIService` de `../core/ai_service` e `SiteRepository` de `../db/repositories/site-repository` (acoplamento direto a implementações concretas, sem interfaces).

Conclusão: a estrutura antiga foi (parcialmente) substituída pela estrutura hexagonal nova. Isso é uma refatoração arquitetural em andamento, não uma feature nova.

## 2. Entry points

- `src/server.ts` — HTTP/WebSocket. Usa Hono (`app.fetch`) + `Bun.serve`-style `websocket` handlers (`message`/`open`/`close` delegados a `SocketController`). Registra rota `/search` (linha 23: `app.route("/search", searchRoute)`) e upgrade de WS em `/ws` (linhas 29–31).
- `src/worker.ts` — processo de worker BullMQ (`export const startWorker`). Inicializa `PlaywrightHarvesterAdapter`, `TransformersAIAdapter`, `DrizzleSiteRepository`, `RedisNotifierAdapter`, monta `analyzeSiteDesign` via `makeAnalyzeSiteDesign` e registra um `Worker("capture-jobs", ...)` com `concurrency: 3` (linha 64).
- `package.json` scripts (linhas 6–10): `dev` → `bun --watch src/server.ts`; `worker` → `bun src/worker.ts`; `db:generate`/`db:push` → drizzle-kit contra `src/infra/db/schema.ts` (presumido; ver `drizzle.config.ts` não lido em detalhe).
- Não há CLI adicional encontrada.

## 3. Padrões existentes para problemas semelhantes

- **Result/Railway-oriented programming**: `src/shared/result.ts` define `Result<T,E>` com `ok`/`err`/`isOk`/`isErr`/`map`/`flatMap`/`asyncFlatMap`/`match`/`unwrapOrCrash`/`unwrapOr`/`all`. Referência concreta de uso ponta-a-ponta: `src/app/usecases/analyze-site-design.usecase.ts` (linhas 33–87) — cada etapa de IO (harvester.capture, aiService.generateEmbedding/classifyImage, repo.save, notifier.notify) retorna `Result`, e o fluxo curto-circuita em erro (`if (harvestRes._tag === "Err") return harvestRes`), exceto para classificação de imagem, que é tratada como não-crítica (linhas 58–64, loga warning e segue com lista vazia) — isso é o "railway" descrito no README.
- **Erros tipados por união discriminada**: `src/core/errors/domain.ts` define `HarvestError`, `AiError`, `DatabaseError`, `InfraError`, `AppError` como unions com campo `type` literal — usado consistentemente pelos adapters (`src/infra/external/playwright-harvester.adapter.ts` linha 25 `err({ type: "BrowserInitFailed", cause: e })`; `src/infra/external/ai-transformers.adapter.ts` linhas 20, 29–34).
- **Casos de uso como factory functions com injeção explícita**: `makeAnalyzeSiteDesign(deps)` (`src/app/usecases/analyze-site-design.usecase.ts` linha 20) e `makeSearchSitesUseCase(deps)` (`src/app/usecases/search-sites.usecase.ts` linha 21) — mesmo padrão, cada um recebe um objeto `Deps` tipado pelas interfaces de `core/domain/ports.ts`. Referência para reutilizar esse padrão em novo caso de uso: `src/app/usecases/search-sites.usecase.ts`.
- **Adapters com `static async init()` retornando `Result`** quando a construção pode falhar (I/O, carregamento de modelo): `PlaywrightHarvesterAdapter.init` (`src/infra/external/playwright-harvester.adapter.ts` linhas 17–27) e `TransformersAIAdapter.init` (`src/infra/external/ai-transformers.adapter.ts` linhas 12–22). Consumidos em `src/worker.ts` via `unwrapOrCrash(await X.init(...), "mensagem")` (linhas 18–26) — padrão de "falhar rápido e alto" na inicialização do worker, mas silencioso via Result durante a execução normal.

## 4. Componentes/funções reaproveitáveis

- `src/shared/result.ts` — toda a família Result; qualquer novo fluxo de IO no domínio deveria usá-la (já é o padrão do projeto).
- `src/shared/pipe.ts` — helper de composição `pipe(a, f1, f2, ...)` com overloads tipados até 4 funções; não encontrei nenhum uso atual dele fora da própria definição (`grep` não localizou import de `@shared/pipe` em nenhum outro arquivo) — candidato a uso futuro ou código morto, não confirmado.
- `src/core/domain/ports.ts` — contrato central; qualquer novo adapter (ex.: outro storage, outro harvester) deve implementar uma dessas interfaces para se encaixar no restante do sistema sem tocar em `src/app`.
- `src/core/logic/analysis.ts::synthesizeDesignDescription` — única função de lógica pura de domínio encontrada (sem IO), boa referência de "core" puro testável isoladamente.
- `src/app/usecases/analyze-site-design.usecase.ts` e `search-sites.usecase.ts` — modelo a seguir para qualquer novo caso de uso (pipeline de captura e pipeline de busca, respectivamente).

## 5. Pipeline de ingestão (captura → storage) — o que o código revela

Fluxo real implementado em `makeAnalyzeSiteDesign` (`src/app/usecases/analyze-site-design.usecase.ts`):
1. `notifier.notify(jobId, {type:"STATUS", message:"Harvesting site..."})`
2. `harvester.capture(url)` → `PlaywrightHarvesterAdapter.capture` (`src/infra/external/playwright-harvester.adapter.ts` linhas 29–110): abre um `BrowserContext` com `recordVideo`, navega (`waitUntil:"networkidle", timeout:20000`), rola a página (`scrollPage`, linhas 112–120, 10 iterações de scroll + scroll back to top) para acionar lazy-load, extrai sinais via `page.evaluate` (`extractSignals`, linhas 122–186: domDepth, nodeCount, pageHeight, mainContentWidth, tipografia de h1/body, interactiveElements, dominantColors por heurística simples de `background-color`/`color` do body), tira screenshot full-page, fecha o context e renomeia o vídeo gravado.
3. Erro de navegação retorna `HarvestError` do tipo `"NavigationTimeout"`, que em `src/worker.ts` (linhas 52–55) é tratado como retryable (`throw new Error("Retryable")` → BullMQ vai reprocessar o job); outros erros são tratados como falha permanente (log e retorno `null`).
4. `synthesizeDesignDescription(signals, title)` (`src/core/logic/analysis.ts`) — lógica pura baseada em thresholds hardcoded (ex.: `domDepth > 15 && nodeCount > 1500` → "complexo"; `typographyRatio > 2.2` → "editorial"; `interactiveElements/nodeCount > 0.1` → "altamente interativo") gera uma descrição textual determinística, não usa nenhum modelo de linguagem.
5. Em paralelo (`Promise.all`): `aiService.generateEmbedding(description)` (MiniLM, 384-d) e `aiService.classifyImage(screenshotAbsolute)` (CLIP zero-shot contra labels fixas `["minimalist","corporate","playful","dark theme"]`, threshold default 0.8) — implementados em `src/infra/external/ai-transformers.adapter.ts`.
6. Falha de embedding é crítica (curto-circuita); falha de classificação é tolerada (lista vazia + warning).
7. `repo.save(...)` grava em Postgres via Drizzle (`src/infra/db/drizzle-site.repository.ts`): a tabela `sites` (`src/infra/db/schema.ts`) guarda `id, url, jsonData (jsonb com o snapshot inteiro), designDescription, embedding (vector 384), createdAt`. Ou seja, o snapshot estruturado inteiro (`SiteSnapshot`) é persistido como JSONB, e apenas `url`/`designDescription`/`embedding` são colunas próprias — schema desnormalizado por design, otimizado para reconstruir o snapshot completo e para buscar por vetor/texto.
8. Sucesso dispara `notifier.notify(jobId, {type:"SUCCESS", siteId})`.

O que isso revela do produto: o pipeline inteiro é best-effort e assíncrono, pensado para nunca travar em uma única etapa não essencial (AI tagging, vídeo), mas a persistência é uma única linha desnormalizada — não há normalização de tags visuais em tabela própria (o `visualStyleTags` não aparece na definição de `src/infra/db/schema.ts`, só é passado para `repo.save` como parte do payload; a implementação de `DrizzleSiteRepository.save` não referencia `visualStyleTags` nem `screenshotPath`/`videoPath` como colunas — eles ficam apenas dentro do `jsonData` serializado, ver seção Riscos 6.3).

## 6. Pipeline de busca

`makeSearchSitesUseCase` (`src/app/usecases/search-sites.usecase.ts`): recebe uma string de busca, gera embedding via `aiService.generateEmbedding(query)` (mesmo modelo MiniLM usado na ingestão — garante que query e documentos estão no mesmo espaço vetorial), e chama `repo.searchByVector(vector, minSimilarity, maxResults)` — `SearchConfig` é injetada via `deps.config`, mas **não encontrei nenhum arquivo em `src/infra` ou `src/app` que efetivamente construa/injete esse `SearchConfig`** (nenhum composition-root chama `makeSearchSitesUseCase`) — ver Riscos 6.1.

`DrizzleSiteRepository.searchByVector` (`src/infra/db/drizzle-site.repository.ts` linhas 31–56): usa operador `<=>` do pgvector (distância de cosseno) convertido em similaridade `1 - distância`, filtra por `similarity > threshold`, ordena desc, limita. Extrai `title` e `image` via operadores JSON do Postgres (`jsonData->'meta'->>'title'`, `jsonData->>'screenshotPath'`) — confirma que o dado estruturado vive só dentro do JSONB, não em colunas.

A rota HTTP `GET /search` (`src/infra/http/routes/search.ts`) e o schema de validação de query (`SearchRouteQuerySchema`, em `src/core/domain/schema.ts` linhas 11–13) existem, mas o arquivo de rota está quebrado (ver Riscos 6.2) e não usa `makeSearchSitesUseCase` — usa um `container.searchService` que não existe mais na árvore nova.

## 7. Dívida técnica e riscos

### 6.1 `SearchConfig` de `search-sites.usecase.ts` nunca é construído
Não há nenhuma chamada a `makeSearchSitesUseCase` em `src/server.ts`, `src/worker.ts` ou `src/infra/composition-root.ts`. O caso de uso de busca existe isolado, sem callsite. Confirmado via busca por `makeSearchSitesUseCase` — só aparece na própria definição.

### 6.2 `src/infra/http/routes/search.ts` e `src/infra/http/controllers/socket-controller.ts` estão quebrados / não migrados
Apesar de estarem no diretório novo (`src/infra/http/...`), o **conteúdo** desses dois arquivos ainda referencia a estrutura antiga por caminho relativo, não pelos aliases `@core`/`@infra`:
- `src/infra/http/routes/search.ts` linha 2: `import { SearchRouteQuerySchema } from "../../domain/schema"` → resolve para `src/infra/domain/schema.ts`, que **não existe** (o schema real está em `src/core/domain/schema.ts`).
- `src/infra/http/routes/search.ts` linha 3: `import { container } from "../../container"` → resolve para `src/infra/container.ts`, que **não existe** (`src/container.ts` foi deletado; o `composition-root.ts` novo não exporta `searchService`).
- `src/infra/http/controllers/socket-controller.ts` linha 3: `import { WebSocketMessageSchema } from "../../domain/schema"` → mesmo problema (`src/infra/domain/schema.ts` inexistente).
- `src/infra/http/controllers/socket-controller.ts` linha 4: `import type { NotificationService } from "../../services/notification-service"` → resolve para `src/infra/services/notification-service.ts`, que **não existe** (o arquivo real está em `src/services/notification-service.ts`, fora de `infra`).

Consequência prática: `src/server.ts` importa `searchRoute` de `@infra/http/routes/search` (linha 6) e `SocketController` de `@infra/http/controllers/socket-controller` (linha 5) — ambos os módulos quebrados. Isso indica fortemente que **o servidor HTTP/WS atual não compila/roda** nesta migração incompleta (não executei `bun` para confirmar em runtime, mas os imports relativos apontam para arquivos inexistentes de forma inequívoca — checagem por `Read`/existência de arquivo, não inferência).

### 6.3 Mismatch de tipos em `src/server.ts`
- Linha 12–15: `SocketController` é instanciado com `captureQueue: new BullMQPublisherAdapter()`, mas `SocketController` (no arquivo quebrado citado acima) espera `captureQueue: Queue` (classe do BullMQ) e chama `this.captureQueue.add("capture-url", {...})` diretamente — `BullMQPublisherAdapter` não expõe `.add`, expõe `enqueueCapture(url)` (`src/infra/queue/bullmq-publisher.adapter.ts` linha 9). Incompatibilidade de contrato entre o novo adapter (`IQueuePublisher`) e o controller antigo que ainda espera a API crua do BullMQ.
- Linha 14: `notifier: {} as any // To be refactored next` — comentário do próprio autor confirmando que essa parte está deliberadamente incompleta.

### 6.4 `visualStyleTags`, `screenshotPath`, `videoPath` não são colunas — só existem dentro do JSONB
`src/infra/db/schema.ts` (tabela `sites`) não tem coluna para `visualStyleTags` nem para os paths de mídia. `DrizzleSiteRepository.save` (`src/infra/db/drizzle-site.repository.ts` linhas 9–29) grava `jsonData: data` (o objeto inteiro, incluindo essas propriedades) mas só extrai explicitamente `id, url, designDescription, embedding` como colunas. Isso significa que filtrar/agregar por tag visual exigiria queries JSON ad-hoc (não há índice sobre esses campos). Também note que a assinatura de `save` no repositório (linha 10: `data: SiteSnapshot & { embedding: number[]; designDescription: string }`) não inclui `visualStyleTags` no tipo, embora o usecase passe esse campo (`analyze-site-design.usecase.ts` linha 76) — o dado é aceito de forma estruturalmente compatível (excesso de propriedades permitido em runtime JS) mas o contrato de tipos do repositório está incompleto/inconsistente com o que `ISiteRepository.save` declara em `src/core/domain/ports.ts` (linhas 61–66, que inclui `visualStyleTags` explicitamente). Ou seja, há dois tipos ligeiramente diferentes para o mesmo método `save` — a interface (`ports.ts`) e a implementação (`drizzle-site.repository.ts`) descrevem contratos diferentes.

### 6.5 Config de ambiente duplicada/inconsistente
- `src/config/env.ts` define e valida (zod) `DATABASE_URL`, `REDIS_URL` (opcional), `NODE_ENV`, `PORT`, `LOG_LEVEL` — mas **nenhum outro arquivo importa `env` de `@config/env`** (busquei por `from "@config/env"` / `@config/env`; não há import algum). O módulo existe mas não é usado.
- `src/infra/db/connection.ts` (linhas 5–7) lê `process.env.DATABASE_URL` diretamente, com fallback hardcoded contendo credenciais de exemplo (`postgres://admin:secure_password@localhost:5432/visual_memory`) embutidas no código-fonte.
- `src/infra/db/redis.ts` lê `process.env.REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` separadamente — variáveis diferentes das que `env.ts` valida (`REDIS_URL`, singular, como URL completa). Ou seja, há duas convenções de configuração de Redis coexistindo no repo (`REDIS_URL` vs. `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD`), nenhuma delas efetivamente ligada ao `EnvSchema` validado.

### 6.6 `src/infra/composition-root.ts` está parcial
Só exporta `sharedRepo`, `logger`, `makeNotifier` (linhas 6–9). Não constrói harvester, aiService, nem os usecases — cada entry point (`server.ts`, `worker.ts`) monta suas próprias dependências manualmente e de forma diferente (o server ainda usa os módulos quebrados citados acima; o worker monta tudo via `unwrapOrCrash` diretamente). Não há um único lugar que monte o grafo de dependências de forma consistente — o "composition root" não cumpre integralmente seu papel nomeado.

### 6.7 Nenhum teste automatizado encontrado
Não encontrei nenhum arquivo `*.test.ts`, `*.spec.ts`, nem diretório `test/`/`__tests__/` em `src/`. `package.json` (lido integralmente) não tem script `test`. Toda a lógica pura em `src/core/logic/analysis.ts` e toda a família `Result` em `src/shared/result.ts` — que seriam as partes mais fáceis e valiosas de testar isoladamente — não têm cobertura.

### 6.8 Uso de `console.log`/`console.error` misturado com o logger estruturado
`src/infra/http/controllers/socket-controller.ts` (linhas 45, 51, 60) e `src/services/notification-service.ts` (linhas 23, 45, 69) usam `console.log`/`console.error` diretamente, enquanto o resto do sistema novo padronizou em `ILogger`/`PinoLoggerAdapter` (`src/infra/logging/pino-logger.adapter.ts`). Reforça que esses dois arquivos pertencem à geração antiga, não migrada.

### 6.9 Diretórios não investigados a fundo
`.ai/` e `.fallow/` aparecem como não rastreados (`??`) no `git status` — não explorei o conteúdo deles pois são metadados de ferramentas (provavelmente configuração do Fallow/assistentes de IA), não código de domínio. Não confirmado se contêm algo relevante ao produto; marcado como "not found" para fins de escopo deste levantamento.

## 8. Perguntas em aberto (precisam de resposta antes de qualquer plano)

1. A migração da estrutura antiga para a hexagonal é intencional e em andamento, ou os arquivos antigos deveriam ter sido removidos do working tree junto com a exclusão (ou seja, o `git status` "D" é o estado desejado, faltando só `git add`/commit)? Isso muda completamente a interpretação de "dívida técnica" vs. "trabalho em progresso não finalizado".
2. `src/infra/http/routes/search.ts` e `src/infra/http/controllers/socket-controller.ts` são: (a) sobras esquecidas da estrutura antiga que por engano foram criadas/copiadas dentro de `src/infra/http/`, ou (b) o autor pretendia reescrevê-los e ainda não chegou lá? A resposta determina se o próximo passo é reescrever do zero usando os usecases novos (`makeAnalyzeSiteDesign`, `makeSearchSitesUseCase`) ou apenas corrigir os imports.
3. Qual é a fonte de verdade para configuração de Redis: `REDIS_URL` (validado em `src/config/env.ts`) ou `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` (usado em `src/infra/db/redis.ts`)? Isso afeta diretamente `docker-compose.yml`/`.env` (não auditados em detalhe neste levantamento).
4. O sistema atualmente builda/roda (`bun --watch src/server.ts`)? Não executei o servidor; a análise estática indica que não deveria compilar por causa dos imports quebrados em 6.2, mas isso não foi confirmado em runtime.
5. `visualStyleTags` deveria virar coluna própria (para permitir filtro/facetas na busca), ou o design desnormalizado (tudo em `jsonData`) é intencional para esta fase do produto (uso pessoal, baixo volume)?
6. Existe algum plano para o `SearchConfig` (thresholds `minSimilarity`/`maxResults`) — valores fixos, env vars, ou configurável por request? Hoje não há nenhum lugar que os defina.

## 9. Resumo de paths citados (para referência rápida)

- Entry points: `src/server.ts`, `src/worker.ts`
- Domínio/contratos: `src/core/domain/ports.ts`, `src/core/domain/types.ts`, `src/core/domain/schema.ts`, `src/core/errors/domain.ts`, `src/core/logic/analysis.ts`
- Casos de uso: `src/app/usecases/analyze-site-design.usecase.ts`, `src/app/usecases/search-sites.usecase.ts`
- Adapters: `src/infra/external/playwright-harvester.adapter.ts`, `src/infra/external/ai-transformers.adapter.ts`, `src/infra/db/drizzle-site.repository.ts`, `src/infra/db/connection.ts`, `src/infra/db/redis.ts`, `src/infra/db/schema.ts`, `src/infra/logging/pino-logger.adapter.ts`, `src/infra/queue/bullmq-publisher.adapter.ts`, `src/infra/queue/redis-notifier.adapter.ts`
- Composição/config: `src/infra/composition-root.ts`, `src/config/env.ts`
- Utilitários: `src/shared/result.ts`, `src/shared/pipe.ts`
- Quebrados/legado ainda referenciado: `src/infra/http/routes/search.ts`, `src/infra/http/controllers/socket-controller.ts`, `src/services/notification-service.ts`
- Legado deletado no working tree (existe no histórico git): `src/container.ts`, `src/core/ai_service.ts`, `src/core/analysis.ts`, `src/core/harvester.ts`, `src/core/logger.ts`, `src/core/pipeline.ts`, `src/core/utils.ts`, `src/db/connection.ts`, `src/db/redis.ts`, `src/db/repositories/site-repository.ts`, `src/db/schema.ts`, `src/domain/schema.ts`, `src/domain/types.ts`, `src/http/controllers/socket-controller.ts`, `src/http/routes/search.ts`, `src/jobs/capture-queue.ts`, `src/services/search-service.ts`

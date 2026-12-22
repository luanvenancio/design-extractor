# Bancada de avaliação — entregável obrigatório

Comando: `bun eval/run-eval.ts`. Arquivos: [eval/fixtures.ts](../../eval/fixtures.ts) (28 capturas sintéticas),
[eval/queries.ts](../../eval/queries.ts) (20 consultas de referência), [eval/embedding.ts](../../eval/embedding.ts)
(stand-in determinístico de embedding), [eval/run-eval.ts](../../eval/run-eval.ts) (o script que mede acerto@5).

## Por que fixtures sintéticas, não sites reais

Não existe corpus real capturado (confirmado na sessão: sem dado de uso, sem volume). Sem isso, a bancada teria que
ser vazia ou especulativa. A escolha foi construir 28 capturas sintéticas cobrindo estilos reais de design (SaaS
escuro/claro, e-commerce, portfólio, dashboard, blog, onboarding, empty state, pricing, formulário, landing), com
metadado plausível (título, descrição, tags, tipo de página, cor dominante, razão tipográfica) escrito à mão em vez
de gerado por captura real.

## Por que o embedding é um stand-in, não um modelo real

`eval/embedding.ts` é bag-of-words normalizado sobre um vocabulário fixo de 44 palavras de design — determinístico,
sem download de modelo, sem rede. Isso é necessário justamente porque uma bancada de avaliação precisa dar o
**mesmo número toda vez que roda**, para que a pergunta "essa mudança melhorou a busca?" tenha resposta — um modelo
real (MiniLM/CLIP) tem variação de versão/hardware que atrapalharia exatamente essa comparação. Trocar para o
modelo real depois é uma troca de uma função (`embed()` em `eval/embedding.ts` ou, no sistema real, o produtor
`compute()` de `reprocessEnrichments`), não uma reescrita da bancada.

## O resultado atual

```
acerto@5: 20/20 = 100.0%
  0 miss(es) fora dos gaps já conhecidos
  1 pass(es) vencem por menos de 10% de margem sobre o segundo colocado — frágil, não é acerto confiante
```

## O número está inflado, e por quê — leia isto antes de confiar nos 100%

As fixtures e as queries foram escritas pela mesma pessoa (eu, nesta sessão), com vocabulário deliberadamente
sobreposto — a query `"dark minimalist saas landing"` e a fixture `dark-saas-serif` compartilham quase todas as
palavras por construção. Rodei os dois canais isolados para confirmar a suspeita:

```
text-only  hit@5: 20/20
vector-only hit@5: 20/20
```

Os dois canais sozinhos já acertam tudo — o que significa que **esta bancada, como está, não testa se combinar os
dois canais ajuda, nem testa generalização semântica real**. Ela testa (e prova, com confiança) que o encanamento
inteiro — schema → índice → ranking → resultado — está corretamente ligado de ponta a ponta. É um teste de
mecanismo, não um teste de qualidade de recuperação. Dizer "100%!" sem essa ressalva seria exatamente o tipo de
número que engana em vez de informar — o que o resto desta sessão tratou como o pecado central de projetos assim.

Para não deixar isso só como confissão, adicionei uma pressão adversarial real: `ecommerce-checkout-plain` é um
decoy com tags e descrição **idênticas** a `ecommerce-checkout-stepper` — simulando o fato de que, hoje, nada no
schema distingue "tem stepper" de "não tem" (ADR-1 não implementada). A query `q03` "passa", mas o script agora
imprime `[THIN MARGIN]` para ela: o primeiro colocado vence o segundo por menos de 10%, ou seja, é um empate
desfeito por ordem de inserção, não uma detecção real. Isso é o achado mais honesto da bancada — e é o mesmo
achado do Prompt 1 ("0 de 5 buscas de componente acertam"), agora medido em vez de sentido.

## O que fazer com isto

1. Quando o `TransformersAIAdapter` real for ligado via `reprocessEnrichments`, rode esta mesma bancada (fixtures e
   queries continuam válidas — só o `embed()` muda) e espere o número **cair** do 100% atual. Essa queda é a
   linha de base real; o 100% de hoje nunca foi a linha de base.
2. Leia sempre a saída completa (`THIN MARGIN`, `known gap`), nunca só o percentual agregado. Um 80% com margens
   largas é mais saudável que um 100% cheio de empates.
3. Ao adicionar uma consulta nova de teste de valor, prefira escrevê-la ANTES de garantir que alguma fixture bate
   com ela por vocabulário — o viés de construção desta rodada veio exatamente da ordem inversa.

---
type: concept
title: LLM Gateway & Prompt Management
description: >
  How Retrieva calls models and resolves prompts: a single createLLM() over an OpenAI-compatible gateway
  (LiteLLM → Anthropic/Azure/Bedrock), prompt management via Langfuse with a mandatory Git fallback, and
  tracing callbacks. The Git fallback must never be bypassed by a Langfuse error.
tags: [llm, gateway, litellm, prompts, langfuse, promptmanager, tracing, resilience]
sources:
  - repo://config/llmProvider.ts
  - repo://config/promptManager.ts
  - repo://config/tracing.ts
  - repo://config/embeddings.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-12-05T00:00:00Z" }
---

# LLM Gateway & Prompt Management

## Calling a model

All LLM calls go through `createLLM(...)` (`repo://config/llmProvider.ts`) — a thin factory returning an
object with `.invoke(messages, { callbacks })`. It targets an **OpenAI-compatible gateway** (LiteLLM),
which routes to the real providers (chat: Anthropic → Bedrock → Azure fallback chain; embeddings: Azure
`text-embedding-3-small`). Services import it lazily (`const { createLLM } = await import(...)`), which is
why tests mock `config/llmProvider.js`.

Embeddings have their own config (`repo://config/embeddings.ts`) — note the gateway **model name is an
alias** (e.g. `embed`), so the vector dimension can't be inferred from it; it's set explicitly (see
[[../workflows/evidence-ingestion-rag]]).

## Prompt management

`repo://config/promptManager.ts` exposes one `resolve<Feature>Prompt()` per use case (e.g.
`resolveDdqContradictionPrompt`, `resolveExitBlueprintPrompt`, `resolveGenericIngestionPrompt`,
`resolveRagPrompt`). Each delegates to the internal `resolveManagedPrompt({ name, fallbackTemplate, vars,
fallbackConfig })`:

1. Try the **managed** prompt from Langfuse (`getLangfusePrompt` from `repo://config/tracing.ts`) at the
   active label (`latest` in dev, `production` in prod) → compile with vars.
2. On ANY failure — Langfuse down, misconfigured, or compile error — **fall back to the Git-committed
   `fallbackTemplate`**. This is the whole point of prompt management: a provider outage must degrade to
   the version-controlled prompt, never break the feature.

> **Invariant (hardened):** `resolveManagedPrompt` wraps the `getLangfusePrompt` call in try/catch so it
> can never throw past the Git fallback. A missing/throwing Langfuse client resolves to Git, not an error.
> (Regression history: the fetch was once un-guarded, which broke every default-LLM-path unit test and
> would have broken the feature on a real Langfuse hiccup.)

## Tracing

`repo://config/tracing.ts` provides `getCallbacks({ feature, sessionId })` (observability spans, passed to
`.invoke`) and `getLangfusePrompt`. Isolation metadata (tags / session / user) is attached per request. The
gateway-level Langfuse callback traces the raw LLM calls; the app-level SDK handles prompt management +
app spans.

## Swappable boundary (sovereignty)

Inference is a **swappable boundary**, not a baked-in call to one US model vendor — the architectural
reason Retrieva can run EU-sovereign or fully air-gapped (product Clause 4, *sovereignty & self-hostable*):

- **Chat** has **no per-provider SDK**. `createLLM()` resolves a single endpoint from env
  (`LITELLM_BASE_URL`, falling back to `OPENAI_API_BASE`/`AZURE_OPENAI_ENDPOINT`;
  `repo://config/llmProvider.ts`) and the gateway owns provider routing + fallbacks. Re-pointing that one
  URL at an EU-region model, an EU-sovereign provider, or a local gateway is a config change, not code.
- **Embeddings default to self-hosted** — `EMBEDDING_PROVIDER` defaults to `ollama` against
  `OLLAMA_BASE_URL` (`repo://config/embeddings.ts`); the Azure/OpenAI/LiteLLM paths are opt-in via env. So
  the embedding half of the pipeline can be fully local with no external egress.

Together: chat + embeddings can both be pinned EU-sovereign or local **without touching the app** — the
deterministic engine + local models give a no-egress profile. (Honest scope: the *default* gateway routing
targets managed EU models for quality; the point is the operator **can** pin inference local/sovereign, and
the data of record is self-hosted either way — see [[../architecture/overview#deployment-posture--self-hostable--sovereign]].)

## Agent notes

- To add an LLM-backed feature: add a `resolve<X>Prompt` (with a Git `fallbackTemplate`) +
  `createLLM().invoke([...], { callbacks: getCallbacks(...) })`. Don't call a provider SDK directly.
- When unit-testing a default LLM path, mock `config/llmProvider.js` (`createLLM → { invoke }`) AND stub
  `config/tracing.js`'s `getLangfusePrompt` (or rely on the Git fallback) — otherwise the resolver can't
  reach `invoke`.

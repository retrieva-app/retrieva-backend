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
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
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

## Agent notes

- To add an LLM-backed feature: add a `resolve<X>Prompt` (with a Git `fallbackTemplate`) +
  `createLLM().invoke([...], { callbacks: getCallbacks(...) })`. Don't call a provider SDK directly.
- When unit-testing a default LLM path, mock `config/llmProvider.js` (`createLLM → { invoke }`) AND stub
  `config/tracing.js`'s `getLangfusePrompt` (or rely on the Git fallback) — otherwise the resolver can't
  reach `invoke`.

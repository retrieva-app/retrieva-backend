---
type: quickstart
title: Quickstart — retrieva-backend wiki
description: Agent entry point. When the OpenWiki MCP retrieval tools aren't available, start here and
  follow the links. Material facts are grounded in versioned git evidence (.claims/).
tags: [quickstart, entry, nav]
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-30T00:00:00Z" }
---

# Quickstart — retrieva-backend wiki

> Agent fallback entry (the `AGENTS.md` OpenWiki block points here when `openwiki_search`/`openwiki_read`
> aren't wired). Full overview: [`index.md`](./index.md). **Treat source code + tests as authoritative**;
> this wiki is grounded context, not a correctness guarantee.

## What this repo is

The **DORA ICT third-party-risk backend** (Express 5 / TypeScript / Drizzle / Postgres 17 / Qdrant) — the
system of record + API + AI assessment orchestration for Retrieva. Guiding invariant: **AI proposes;
humans own every material/regulatory decision** (enforced in `services/security/can.ts`).

## Map (where to look)

- **Architecture** — [overview](./architecture/overview.md) ·
  [domain model (arrangement star)](./architecture/domain-model.md) ·
  [authorization (roles/capabilities/SoD)](./architecture/authorization-model.md) ·
  [data layer](./architecture/data-layer.md)
- **Workflows** — [assessment pipeline](./workflows/assessment-pipeline.md) ·
  [arrangement lifecycle](./workflows/arrangement-lifecycle.md) ·
  [evidence ingestion + RAG](./workflows/evidence-ingestion-rag.md) ·
  [cross-source reconciliation](./workflows/cross-source-reconciliation.md) ·
  [Register of Information](./workflows/register-of-information.md) ·
  [exception queues](./workflows/exception-queues.md)
- **Integrations** — [LLM gateway & prompts](./integrations/llm-gateway-and-prompts.md) ·
  [object storage](./integrations/object-storage.md) · [async jobs](./integrations/async-jobs.md)
- **Operations** — [running locally](./operations/running-locally.md) ·
  [testing](./operations/testing.md) · [API surface](./operations/api-surface.md)
- **Product wiki** (frontend + crew) — the sibling `retrieva` repo at `openwiki/` (same workspace).

## Grounded Claims (verify before trusting)

Material facts are tracked to **versioned git blobs** in [`.claims/`](./.claims/README.md). Before relying
on a claim whose source you're about to change — or to find docs the code has outgrown:

```bash
python3 openwiki/.claims/claims.py check      # flags STALE claims (source blob drifted) → re-review
python3 openwiki/.claims/claims.py generate   # re-ground after updating a page
```

## Non-negotiable invariants (enforced in code)

1. **Human-decision invariant** — AI proposes; a human with the right capability approves via an exception
   queue (maker ≠ checker). Never auto-apply a material/regulatory decision.
2. **Isolation at the data layer** — every repository read/write carries the entity-scope condition.
3. **Add a router ⇒ register it in `openapi/mounts.ts`** (the drift-guard test enforces this).
4. **LLM features** — call `createLLM().invoke(...)` + a `promptManager` resolver with a Git fallback;
   never a provider SDK directly.

Human-facing docs live in `docs/` (Docusaurus + DORA cert evidence) — complementary, not replaced.

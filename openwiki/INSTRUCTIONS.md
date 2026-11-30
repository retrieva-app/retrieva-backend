# OpenWiki — scope & maintenance instructions

> User-authored. Preserved across regenerations. Guides what this wiki should (and should not) cover.

## Purpose

Agent-optimized **durable context** for Retrieva, in the Open Knowledge Format (OKF v0.2). A coding agent
should be able to read a handful of these pages and understand how a feature works, where its code lives,
and what invariants it must not break — *before* grepping 611 files.

## Scope — IN

- **Architecture & domain model**: the arrangement star schema (the DORA "fact"), the RT.02.01 Register
  projection, the authorization model (role_assignments + capabilities + SoD), the data layer.
- **The core workflows**: AI assessment pipeline (LangGraph + CrewAI), arrangement lifecycle, evidence
  ingestion + per-arrangement RAG, cross-source reconciliation, Register of Information, the exception
  queues (findings / risks / contradictions / reconciliation / completeness).
- **Integrations**: the LLM gateway + prompt management (+ Langfuse), object storage, async jobs.
- **Operations**: running locally, the test pyramid, the API surface.

## Scope — OUT

- Line-by-line file documentation (the code is the detail; link to it, don't restate it).
- The human-facing product docs (`repo://docs/**`, a Docusaurus/ADR site) — this wiki is for *agents* and
  is complementary, not a replacement. Link to ADRs where they justify a decision.
- Secrets, credentials, infra endpoints.

## Invariants every page must respect

1. **Human-decision invariant** — AI proposes; a human with the right capability approves. Never document
   a path that auto-applies a material/regulatory decision.
2. **Deployment-repo separation** — application code lives here; deployment config lives in
   `minicloud-gitops`. Don't blur them.
3. **Ground material claims** in `repo://<path>`; prefer the authoritative file over prose.

## When regenerating

- Keep front matter `type`/`title`/`description`/`tags`; bump `generated.at` on body change.
- Re-verify a page when its cited sources change (esp. `db/schema/*`, `services/orchestrator/*`,
  `services/security/*`, `config/*`).

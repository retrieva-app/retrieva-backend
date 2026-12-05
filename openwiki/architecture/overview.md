---
type: architecture-overview
title: System Overview
description: >
  Top-level map of Retrieva — the three containers (Express backend, Next.js BFF, CrewAI A2A crew),
  the request/runtime path, how the AI assessment is orchestrated with a human-in-the-loop gate, and
  where the data lives (Postgres / Qdrant / Redis / Cloudflare R2).
tags: [architecture, overview, containers, runtime, a2a, langgraph]
sources:
  - repo://index.ts
  - repo://app.ts
  - repo://openapi/mounts.ts
  - repo://services/orchestrator/assessmentGraph.ts
  - repo://services/orchestrator/crewClient.ts
  - repo://config/db.ts
  - repo://config/storage.ts
  - repo://config/embeddings.ts
  - repo://workers/index.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-12-05T00:00:00Z" }
---

# System Overview

## Containers (C4 level 2)

```
Browser ──▶ Next.js 16 BFF (retrieva/frontend)
               │  server-side calls (runtime-config, no baked env)
               ▼
         Express 5 API (retrieva-backend)  ◀── the system of record + orchestration
               ├── Postgres 17        (relational SoR — 41 Drizzle tables)
               ├── Qdrant             (per-arrangement evidence vectors — RAG)
               ├── Redis / BullMQ     (async jobs: completeness audit, reminders, …)
               ├── Cloudflare R2 (S3) (evidence source documents — DORA retention)
               └── A2A ──▶ CrewAI crew (retrieva-assessment-crew)  — gap analysis
         External: LLM gateway (LiteLLM → Anthropic/Azure/Bedrock) · Langfuse (prompts + tracing)
```

- **Backend** (`repo://app.ts`): the authority. Every router is registered in one mount table
  (`repo://openapi/mounts.ts`) — see [[../operations/api-surface]]. Entry `repo://index.ts` runs Drizzle
  migrations (`repo://db/migrate.ts`) then starts Express.
- **Frontend**: a browser BFF; it reads runtime config (no `NEXT_PUBLIC_*` baked at build) so one image
  runs in any environment. Feature-sliced (`retrieva/frontend/src/features/*`).
- **Crew**: a standalone Python CrewAI service exposed over **A2A** (agent-to-agent). The backend calls it
  from the assessment `gap` node when `CREW_A2A_ENABLED=true` (`repo://services/orchestrator/crewClient.ts`);
  otherwise the in-process engine runs (`repo://services/assessment/assessmentEngine.ts`).

## Runtime shape (backend)

- **Express 5 + TypeScript**, run directly via `tsx` (no build step; `node --import tsx index.ts`).
- **Layering**: `routes`/`modules/*/*.routes.ts` (HTTP) → controllers (`modules/*/*.controller.ts`) →
  **services** (`services/*` — 22 domains, the business logic) → **repositories**
  (`repositories/drizzle/*` — all SQL) → Drizzle → Postgres. See [[data-layer]].
- **Multi-tenant isolation** is enforced at the data layer via entity-scope conditions
  (`repo://services/security/entityScope.ts`) applied inside every repository query — see
  [[authorization-model]].
- **Async tier**: a separate `worker` process (`repo://workers/index.ts`) consumes BullMQ queues. The web
  process only *enqueues*; without the worker, queued jobs never run — see [[../integrations/async-jobs]].

## AI orchestration (the spine)

The compliance assessment is a **LangGraph `StateGraph`** (`repo://services/orchestrator/assessmentGraph.ts`)
with nodes `intake → gap → findings` plus a terminal `halt`, and a **human-confirm interrupt** between
intake and gap (the run suspends `waiting_human` at `confirm_gate`; a human confirms, then it resumes).
The `gap` node is where the LLM lives — either the in-process engine or the A2A crew. **Routing edges are
data-conditional, never LLM-decided** (halt-on-doubt: low confidence → `halt`, nothing partial becomes
authoritative). Full detail: [[../workflows/assessment-pipeline]].

## The product's organizing principle

**AI discovers / reasons / proposes; humans own material + regulatory decisions.** Every AI output lands
in an [[../workflows/exception-queues|exception queue]] as a *draft* and is approved by a human holding the
right capability (`repo://services/security/can.ts`) under separation-of-duties (maker ≠ checker). This is
the single most important invariant in the codebase.

## Deployment posture — self-hostable & sovereign

Product principle (Clause 4, *sovereignty & self-hostable by design*): the financial entity's regulated
data never has to leave infrastructure it controls, and inference is a boundary it can swap — so the
compliance tool is not itself a third-party-ICT / data-residency risk under the regulation it serves.
Two consequences are visible in the app code, and an agent must not break them:

- **The data of record is operator-provisioned, never baked.** The relational SoR reads
  `DATABASE_URL` **at call time** (`repo://config/db.ts` — the pool is created lazily and throws if it is
  unset, so the connection is a deployment input, not a compiled-in endpoint); evidence vectors live in a
  per-arrangement Qdrant collection; source documents go to an **S3-compatible** object store selected
  from env (R2 → DO Spaces) that **gracefully no-ops when neither is configured**
  (`repo://config/storage.ts`). EU residency / full self-hosting is therefore a *deployment choice*, not a
  capability gated in code — the stack is plain containers (see the C4 map above) that run under one
  `docker compose` or on the customer's own Kubernetes.
- **Inference is a swappable boundary** — the app carries **no provider SDK**; it targets a single
  OpenAI-compatible gateway endpoint from env and embeddings default to **self-hosted Ollama**, so chat +
  embeddings can be pinned EU-sovereign or fully local (air-gapped) without a code change. Detail:
  [[../integrations/llm-gateway-and-prompts]].

> **Agent invariant:** do not introduce a *mandatory* dependency on a single foreign-hosted SaaS for the
> data of record, and do not hardcode a provider endpoint. External services stay optional + swappable
> behind env (same discipline as the LLM gateway, the object-storage no-op, and the Indra OCR fallback).

## Where to go next

- The regulated fact and how the Register falls out of it → [[domain-model]]
- Who can do what, and the SoD gates → [[authorization-model]]
- How data is stored and queried → [[data-layer]]

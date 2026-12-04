---
okf_version: "0.2"
type: wiki-index
title: Retrieva — Agent Wiki
description: >
  Durable, agent-optimized context for Retrieva — an AI-native DORA (Regulation (EU) 2022/2554)
  ICT third-party-risk / GRC product. This wiki maps the backend (Express 5 / TypeScript / Drizzle /
  Postgres / Qdrant), the Next.js BFF frontend, and the CrewAI A2A assessment crew, with claims
  grounded in versioned source files.
tags: [retrieva, dora, ict-risk, grc, index, overview]
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Retrieva — Agent Wiki

**Read this wiki first, then open source files for detail.** Material claims cite their evidence as
`repo://<path>`. Pages cross-link with relative Markdown links.

## What Retrieva is

Retrieva is a **DORA ICT third-party-risk / GRC product**: a financial entity registers its ICT
contractual **arrangements**, gathers vendor **evidence**, runs **AI-assisted compliance assessments**
(DORA Art. 28/30) with a **human-in-the-loop** maker-checker gate, reconciles contradictions across its
data sources, and projects the regulatory **Register of Information (RT.02.01, Implementing Regulation
(EU) 2024/2956)** on demand — plus concentration analysis, exit strategy, surveillance, and
audit-readiness. The guiding principle: **AI discovers / reasons / proposes; humans own every material or
regulatory decision** (see [[concepts/ai-native-hitl]] in the product docs; `repo://docs/architecture/`).

## The three codebases (one product)

| Codebase | Path | Stack | Role |
|---|---|---|---|
| **Backend** (this repo) | `retrieva-backend/` | Express 5, TypeScript, Drizzle ORM, Postgres 17, Qdrant, Redis/BullMQ | The system of record + API + orchestration + AI pipeline |
| **Frontend** | `retrieva/frontend/` | Next.js 16, React, TypeScript | Browser BFF — 20 feature surfaces (see [[operations/api-surface]]) |
| **Assessment crew** | `retrieva-assessment-crew/` | Python, CrewAI, A2A | The multi-agent gap-analysis crew the backend calls over A2A (see [[workflows/assessment-pipeline]]) |

## Map

- **Architecture** — [[architecture/overview]] · [[architecture/domain-model]] · [[architecture/authorization-model]] · [[architecture/data-layer]]
- **Workflows** — [[workflows/copilot-qa]] · [[workflows/assessment-pipeline]] · [[workflows/arrangement-lifecycle]] · [[workflows/evidence-ingestion-rag]] · [[workflows/cross-source-reconciliation]] · [[workflows/register-of-information]] · [[workflows/exception-queues]]
- **Integrations** — [[integrations/llm-gateway-and-prompts]] · [[integrations/object-storage]] · [[integrations/async-jobs]]
- **Operations** — [[operations/running-locally]] · [[operations/testing]] · [[operations/api-surface]]

## Scale (backend)

~611 TS/JS files · **22 service domains** (`services/*`) · **16 API feature modules** (`modules/*`) ·
**41 Drizzle schema tables** (`db/schema/*`) · **41 migrations** (`db/migrations/*`). Entry point:
`repo://index.ts` (boots migrations → Express app `repo://app.ts`).

## Grounded Claims

Material facts on these pages are tracked to **versioned source evidence** in [`.claims/`](./.claims/README.md)
— each claim → the cited file's git blob SHA, so drift is detectable. Check / re-ground:

```bash
python3 openwiki/.claims/claims.py check      # flag claims whose source blob drifted (→ re-review)
python3 openwiki/.claims/claims.py generate   # re-ground after updating a page
```

A `STALE` flag means "re-read the source and confirm the claim still holds" (CI runs this on PRs). 28
claims across 15 pages at the time of writing.

## Conventions used here

- **Grounded claims** cite `repo://<path>` (optionally `:line`) in prose + `sources:` front matter, and
  are tracked in `.claims/` (above). When a cited file changes materially, `check` flags the claim.
- **Human-decision invariant**: anywhere this wiki says "the AI proposes / drafts", a human approves via
  an [[workflows/exception-queues|exception queue]] before it becomes authoritative. This is enforced in
  code (`repo://services/security/can.ts`), not just convention.

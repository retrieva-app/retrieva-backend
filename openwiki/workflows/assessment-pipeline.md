---
type: workflow
title: AI Assessment Pipeline
description: >
  How a DORA compliance assessment runs: a LangGraph StateGraph with a human-confirm interrupt, a gap
  node that calls either the in-process engine or the CrewAI A2A crew, halt-on-doubt routing, and
  draft findings with grounded citations that a checker approves.
tags: [assessment, langgraph, stategraph, crewai, a2a, findings, halt-on-doubt, hitl]
sources:
  - repo://services/orchestrator/assessmentGraph.ts
  - repo://routes/assessmentRunRoutes.ts
  - repo://services/assessment/assessmentEngine.ts
  - repo://services/orchestrator/crewClient.ts
  - repo://services/assessment/arrangementRag.ts
  - repo://db/schema/findings.ts
  - repo://db/schema/assessmentRuns.ts
  - repo://modules/arrangementAssessment/arrangementAssessment.routes.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# AI Assessment Pipeline

## The StateGraph

`repo://services/orchestrator/assessmentGraph.ts` — a LangGraph `StateGraph` with nodes
`intake → gap → findings` and a terminal `halt`, plus a **human-confirm interrupt** between intake and
gap. State carries `{ runId, organizationId, arrangementId, userId, arrangementSummary, confirmed,
result, status, statusMessage }`. **Edges are data-conditional, never LLM-routed** — the `status` +
`confirmed` fields pick branches.

```
intake ──▶ (interrupt: confirm_gate) ──[human confirms]──▶ gap ──▶ findings
   │                 │                                      │
   │        run suspends: status=waiting_human,             └─[confidence < min]─▶ halt (blocked)
   │        currentNode=confirm_gate; returns the
   └────────arrangement summary for the human to verify
```

- **intake** — loads + validates the arrangement, builds the summary (incl. the contract metadata, so the
  human sees the terms at the gate).
- **confirm gate** — `interrupt()`; the run persists as `waiting_human`. A human verifies the arrangement
  and resumes (see API below). This is the maker's confirmation; it is **not** the finding approval.
- **gap** — the LLM lives HERE (never in routing). Either the in-process engine
  (`repo://services/assessment/assessmentEngine.ts`, default) or the **A2A crew**
  (`repo://services/orchestrator/crewClient.ts`) when `CREW_A2A_ENABLED=true`.
- **findings** — finalize; persist per-control findings as **drafts**.
- **halt** — halt-on-doubt: if confidence < `minConfidence` (default 0.5) the run is blocked for human
  review; nothing partial becomes authoritative.

Durability: a Postgres checkpointer makes runs resumable across restarts; each run has an
`assessment_runs` projection (`repo://db/schema/assessmentRuns.ts`) + a Langfuse trace.

## The crew (A2A)

When enabled, `gap` POSTs to the CrewAI service (`retrieva-assessment-crew`) over A2A with
`{ runId, arrangementId, controlLibraryVersion, controls, clauses, evidenceRefs }`. The crew runs three
agents — **clause-mapper → gap-analyst → control-scorer** — and returns `{ findings, verdicts, citations }`
in the **same schema** as the in-process engine, so persistence is identical. Env: `CREW_A2A_ENABLED`,
`CREW_A2A_URL`, `CREW_A2A_TIMEOUT_MS`.

## In-process engine

`repo://services/assessment/assessmentEngine.ts` runs the DORA control library in sequence; per control:
semantic search over the arrangement's Qdrant collection ([[evidence-ingestion-rag]]) → retrieval context
→ one structured-JSON LLM call → a verdict. Returns `{ findings, coverage, confidence }`.

## Findings

`repo://db/schema/findings.ts`: one per control per arrangement. `verdict ∈ {compliant, non_compliant,
insufficient_evidence, not_applicable, partial}`; `status: draft → approved|rejected|acknowledged`.
Each finding carries **`citations` (jsonb `[{source, snippet}]`)** — the evidence passages that ground it
(deterministic, from Qdrant, not LLM-invented) — plus `confidence`. The AI draft is preserved beside the
human decision.

## API (the live path)

`repo://routes/assessmentRunRoutes.ts` + `repo://modules/arrangementAssessment/arrangementAssessment.routes.ts`:

1. `POST /api/v1/assessment-runs { arrangementId }` → starts; runs to the confirm gate (`waiting_human`).
2. `POST /api/v1/assessment-runs/:id/resume { confirmed: true, reason? }` → advances the gate → gap → findings.
3. `GET  /api/v1/arrangements/:id/findings` → the draft verdicts + citations.
4. `PATCH /api/v1/arrangements/:id/findings/:fid { decision: 'approve'|'reject', reason? }` → **checker**
   decides (SoD: maker ≠ checker — see [[../architecture/authorization-model]]). A `non_compliant` approval
   opens a routed remediation **risk** → [[exception-queues]].

> **Agent note:** the `gap` node is async (the crew/LLM runs after `resume` returns); poll the run status
> until terminal (`done/findings` or `halt`) before reading findings. A direct
> `POST /arrangements/:id/assessment` enqueues to the worker — use `/assessment-runs` for the inline graph.

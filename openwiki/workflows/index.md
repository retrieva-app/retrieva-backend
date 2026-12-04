---
type: index
title: Workflows
description: The core end-to-end flows — AI assessment, arrangement lifecycle, evidence ingestion + RAG,
  cross-source reconciliation, the Register of Information, and the exception queues.
tags: [workflows, index]
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Workflows

- [[copilot-qa]] — the org-wide conversational DORA copilot: vendor docs + DORA KB + a live Register snapshot (as a cited source), judge-verified.
- [[assessment-pipeline]] — LangGraph StateGraph (intake → human gate → gap → findings) + the CrewAI A2A crew; halt-on-doubt.
- [[arrangement-lifecycle]] — prospect → due_diligence → active → … → exited; the onboarding gate (pre-contract DD before activation).
- [[evidence-ingestion-rag]] — upload → parse (Indra/Docling/local) → per-arrangement Qdrant + R2 retention.
- [[cross-source-reconciliation]] — detect contradictions across contract / service / supplier / evidence → routed exception cases.
- [[register-of-information]] — RT.02.01 projection from the graph, completeness audit, XLSX/CSV export, reportability filtering.
- [[exception-queues]] — the inbox pattern shared by findings, risks, contradictions, reconciliation, and completeness.

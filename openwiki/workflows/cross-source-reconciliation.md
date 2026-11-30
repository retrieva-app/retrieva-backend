---
type: workflow
title: Cross-Source Reconciliation
description: >
  The differentiated engine: detect CONTRADICTIONS across the heterogeneous sources describing one
  arrangement (contract terms, service/function records, supplier/provider profile) and raise prioritised
  exception cases routed to the responsible role.
tags: [reconciliation, contradictions, exception-queue, deterministic-rules, sod]
sources:
  - repo://services/reconciliation/reconciliationRules.ts
  - repo://services/reconciliation/reconciliationService.ts
  - repo://repositories/drizzle/ReconciliationRepository.ts
  - repo://db/schema/reconciliationCases.ts
  - repo://modules/reconciliation/reconciliation.controller.ts
  - repo://modules/reconciliation/reconciliation.routes.ts
  - repo://tests/unittest/reconciliationRules.unit.test.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Cross-Source Reconciliation

## What it does

Beyond the per-document checks, this engine detects when two **sources** describing the same arrangement
**disagree** — the DORA "reconcile contract vs service record vs supplier data" requirement. It is
**deterministic rules + an exception inbox** (the brief's "Rules + AI"; the structured checks are the
robust core, an evidence/semantic tier can layer on later).

## The pure rules

`repo://services/reconciliation/reconciliationRules.ts` — `reconcileArrangement(input, now)`, pure (no
DB/LLM, unit-tested in `repo://tests/unittest/reconciliationRules.unit.test.ts`). Six checks, each
returning a case with `severity`, the disagreeing `sources[]`, a `proposedCorrection`, and a `routedRole`:

| check | fires when | severity | routed to |
|---|---|---|---|
| `cif_flag_mismatch` | arrangement criticality (CIF) vs its business function's critical-or-important flag disagree | high | ict_risk_officer |
| `contract_end_source_mismatch` | arrangement contract end ≠ the vendor-profile contract end | medium | legal |
| `data_residency_vs_provider_country` | declared EU/EEA residency but a non-EEA provider country | high | dpo |
| `notice_window_missed` | notice period > days remaining to contract end (window closed) | high | legal |
| `lifecycle_vs_contract_date` | active-but-expired, OR prospect/DD but a signed contract already recorded | high/med | ict_risk_officer / procurement |
| `provider_lei_missing` | a contracted arrangement's provider has no LEI (RT.02.01 needs it) | high/med | procurement |

## The IO wrapper + inbox

`repo://services/reconciliation/reconciliationService.ts` — `runReconciliation({ organizationId,
arrangementId? })` loads the graph, assembles each arrangement's cross-source snapshot (provider country +
the second-opinion vendor contract-end come from the linked workspace / provider node), runs the rules,
and **idempotently upserts** cases while **auto-resolving stale** ones (reconvergence). Cases persist in
`repo://db/schema/reconciliationCases.ts` (`reconciliation_cases`; dedup on org+arrangement+check;
`sources` jsonb, `proposed_correction`, `routed_role`, status open→acknowledged→resolved→dismissed).

## API

`repo://modules/reconciliation/reconciliation.routes.ts`:
- `POST /api/v1/reconciliation/run [{ arrangementId }]` — run (whole org or one arrangement).
- `GET  /api/v1/reconciliation [?status=open]` — list cases.
- `PATCH /api/v1/reconciliation/:id { status, decisionReason? }` — decide.

**SoD** (`repo://modules/reconciliation/reconciliation.controller.ts`): a case may be decided only by a
user who **holds its `routedRole`** (incl. maker roles like `procurement` for cases routed to them) or an
**override** role (`entity_admin`/`group_admin`/`group_risk`). An unrelated maker is 403. This mirrors the
findings inbox — see [[exception-queues]] + [[../architecture/authorization-model]].

> **Agent note:** re-running is safe (idempotent). A fixed contradiction auto-resolves on the next run; a
> genuinely new one opens. Human decisions (acknowledged/resolved/dismissed) are sticky across re-runs.

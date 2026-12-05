---
type: workflow
title: Register of Information (RT.02.01)
description: >
  The DORA Register of Information as an on-demand PROJECTION of the arrangement graph (EBA ITS templates
  B_01/B_02/B_03/B_05 + subcontracting), its completeness audit, XLSX/CSV export, and the reportability
  filter for the formal submission.
tags: [register, rt0201, roi, eba-its, 2024-2956, completeness, export, reportability]
sources:
  - repo://services/registerProjection.ts
  - repo://services/registerProjectionService.ts
  - repo://config/register/rt0201FieldMap.ts
  - repo://services/registerExportService.ts
  - repo://modules/register/register.routes.ts
  - repo://services/completeness/rules.ts
  - repo://repositories/drizzle/CompletenessRepository.ts
  - repo://db/schema/reportabilityDeterminations.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Register of Information (RT.02.01)

## It's a projection, not a form

Per Implementing Regulation **(EU) 2024/2956** (EBA ITS), the Register is **generated on demand** from the
arrangement graph ([[../architecture/domain-model]]) — never a separately-maintained copy (no double
entry). Pure assembly in `repo://services/registerProjection.ts` (`assembleRegister(graph)`); the IO
wrapper `repo://services/registerProjectionService.ts` reads the live graph and calls it.

## Templates

`repo://config/register/rt0201FieldMap.ts` defines the EBA template families, each column with a `code`,
`label`, `required` flag, and a `source(row)` accessor:

- **B_01** — entity maintaining the register (one row per legal entity: LEI, country, group hierarchy).
- **B_02** — contractual arrangements (one row per arrangement = the fact), incl. the **B_02.02 contract
  terms** (reference, start/entry-into-force, end date, notice periods, governing-law country), criticality,
  data classes/residency, dependency, exit difficulty, lifecycle status.
- **B_03** — intra-group arrangements (the subset of B_02 with a group provider). An **intra-group**
  arrangement (HQ provides ICT to a branch) has `arrangement_type='intra_group'` and a **group provider
  node** — one whose `legal_entity_id` back-references the providing group entity (ADR-0007). The write
  path (`confirmProposal`) resolves HQ via `resolveGroupProviderNode` and enforces `intra_group ⟺ group
  provider`; `_isIntraGroup` on B_02 keys off `arrangement_type`.
- **B_05** — ICT providers (one row per provider identity: LEI, country, type).
- **subcontracting** — one row per provider→subcontractor edge (nth-party).

A **required** field that resolves null surfaces as a **gap** (never a silent blank).

## Completeness audit

`repo://services/completeness/rules.ts` (+ `repo://repositories/drizzle/CompletenessRepository.ts`) —
deterministic (no LLM) checks: missing required fields, CIF/flag inconsistency, LEI missing/invalid-format,
contract expiry (keyed off the arrangement's own `contract_end_date`, authoritative, fallback to
evidence validity), unmapped/unconfirmed sub-chains. Findings land in an inbox ([[exception-queues]]). Runs
**async on the worker** (`POST /api/v1/register-completeness/run` enqueues → poll) — see
[[../integrations/async-jobs]].

## Export

`repo://services/registerExportService.ts` → `GET /api/v1/register/export?format=xlsx|csv[&template=B_02]`
(`repo://modules/register/register.routes.ts`). XLSX = one sheet per template + a Gaps sheet; CSV = one
template at a time.

## Reportability (formal filter)

`repo://db/schema/reportabilityDeterminations.ts` — an append-only, human-only (`reportability:determine`)
determination of whether each arrangement is reportable. When the cutover flag is on, the **formal**
RT.02.01 export filters to reportable + contracted-lifecycle arrangements; the **working** register is
unfiltered. Proposer ≠ approver; immutable audit trail.

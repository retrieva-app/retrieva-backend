---
type: concept
title: Domain Model — the Arrangement Star
description: >
  The ICT contractual ARRANGEMENT is the fact DORA regulates, modelled as a star schema (fact +
  dimensions). Everything else — the Register of Information, concentration, exit strategy — is a
  projection or traversal over this graph.
tags: [domain-model, arrangement, star-schema, rt0201, dora, dimensions]
sources:
  - repo://db/schema/arrangements.ts
  - repo://db/schema/legalEntities.ts
  - repo://db/schema/businessFunctions.ts
  - repo://db/schema/providerDependencies.ts
  - repo://db/schema/ictServices.ts
  - repo://db/schema/evidence.ts
  - repo://db/schema/enums.ts
  - repo://db/schema/index.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Domain Model — the Arrangement Star

## The fact: an arrangement

DORA regulates the **ICT contractual arrangement**, not the vendor. "France / Azure / Claims" and
"Belgium / Azure / email" are *different* arrangements (different criticality, data, exit risk) even
though Microsoft is one provider. So the **arrangement is the fact** and the rest are **dimensions**
(`repo://db/schema/arrangements.ts`):

```
                         ┌──────────────┐
          legal_entity ──┤              ├── provider_node   (the shared "assess Microsoft once" identity)
      business_function ─┤  ARRANGEMENT ├── ict_service
                         └──────┬───────┘
                                │ attributes: arrangement_type (external|intra_group), criticality (CIF),
                                │ dependency, exit_difficulty, data_classes[], data_residency,
                                │ lifecycle_status, + arrangement-scoped CONTRACT metadata
                                ▼
                            evidence (two-tier: provider-global | arrangement-local)
```

### Dimensions

- **legal_entity** (`repo://db/schema/legalEntities.ts`) — the financial entity (LEI, country,
  group hierarchy). RT.02.01 **B_01**.
- **business_function** (`repo://db/schema/businessFunctions.ts`) — carries `critical_or_important` (the
  DORA CIF proportionality flag).
- **provider_node** (`repo://db/schema/providerDependencies.ts`, table `provider_nodes`) — ONE node per
  provider per org (deduped by canonical name) = the "assess the provider once" identity. Carries `lei`,
  `country`, `provider_type`, optional `workspace_id` (the legacy vendor profile). RT.02.01 **B_05**.
  `provider_dependencies` holds the **nth-party** (sub-processor) edges (Art. 29/30 sub-chain).
- **ict_service** (`repo://db/schema/ictServices.ts`) — the specific service the provider supplies.

### Arrangement attributes (selected)

- `criticality` (CIF: critical / important / standard), `dependency`, `exit_difficulty` — the risk shape.
- `data_classes[]` + `data_residency` — what crosses and where.
- `lifecycle_status` — the state machine ([[../workflows/arrangement-lifecycle]]); enum in
  `repo://db/schema/enums.ts` (`arrangement_lifecycle`).
- **Arrangement-scoped contract metadata** (`contract_reference`, `contract_start_date`,
  `contract_end_date`, `notice_period_days`, `provider_notice_period_days`, `governing_law_country`) —
  RT.02.01 B_02.02. These live on the **arrangement**, not the vendor, so the same provider can back two
  functions under two different contracts (migration `0038`).

## Evidence (two-tier)

`repo://db/schema/evidence.ts`: `scope = 'provider'` (ISO 27001 / SOC 2 / sub-processor list — shared
across all arrangements for that provider) **or** `scope = 'arrangement'` (contract / exit plan — private
to one arrangement). Deduped by content `hash`; the raw file is retained in object storage via
`storage_key` (see [[../workflows/evidence-ingestion-rag]] + [[../integrations/object-storage]]).

## Why this matters: the Register is a PROJECTION

Because the arrangement graph *is* the regulated truth, the **Register of Information (RT.02.01)** is
**generated on demand** from this graph — there is no separately-maintained register form (no double
entry). The projection assembles B_01 / B_02 / B_03 / B_05 / subcontracting templates; a missing required
field surfaces as a *gap*, never a silent blank. See [[../workflows/register-of-information]]
(`repo://services/registerProjection.ts`). Concentration and exit analysis are likewise **traversals** of
the same provider graph.

## Schema barrel

All tables are exported from `repo://db/schema/index.ts` (41 tables). The Drizzle client binds this barrel
(`repo://config/db.ts`). See [[data-layer]] for the ORM + repository conventions.

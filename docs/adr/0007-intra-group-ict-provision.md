# ADR-0007 — Intra-group ICT provision (HQ provides to branches)

- **Status:** **Accepted.** Implemented incrementally by sprint **RTV-115** (RTV-116 first).
- **Date:** 2026-12-05
- **Area:** DORA Register of Information (RT.02.01 B_03 intra-group), the arrangement star schema,
  the provider-dependency graph, concentration.
- **Builds on:** `legalEntities.ts` domain-model ADR §1/§8 (GROUP → LEGAL ENTITY → BUSINESS FUNCTION →
  ARRANGEMENT; group-ready, features deferred / RTV-35) · ADR-0001 (concentration function model).

## Context

A group runs a **headquarters that both operates and provides ICT to its branches**: HQ procures
Microsoft 365 / Azure from Microsoft and makes them available to every branch, while branches also
source their own local software (directly, or via an external *prestataire*). Each branch is a separate
financial entity that must file its own Register of Information.

The schema is already **group-ready**: `legal_entities` has `parent_entity_id` + `is_group_entity`, and
`arrangements.arrangement_type ∈ {external, intra_group}`. But there is **no agreed representation** of
"HQ provides service S to branch B", no validation, and no way to name HQ as a *provider*. This ADR
fixes the canonical model so RTV-116…120 build on one decision.

## Decision drivers

1. **DORA faithfulness** — the ESAs treat an intra-group ICT provider as an ICT third-party provider
   *from the receiving entity's perspective*, flagged intra-group (RT.02.01 B_03); each entity files its
   own register.
2. **Fit the existing schema** — the star is **one arrangement = one _consuming_ legal entity**; the
   `intra_group` enum already exists for exactly this.
3. **Traceability** — a branch's register must trace branch → HQ → ultimate provider (Microsoft).
4. **Minimal, additive, reversible schema change** — no risky `ALTER TYPE` in a migration transaction.

## Decision

**(1) Model intra-group provision as _reprovisioning_, not an umbrella contract.**
HQ's purchase is an `external` arrangement **HQ ↔ Microsoft**; each branch's use is a separate
`intra_group` arrangement **Branch ↔ HQ** (HQ is the provider). An app served to N branches = N
intra-group rows + HQ's 1 external row. This matches the one-consuming-entity-per-arrangement star and
gives each branch its own register slice. *(Rejected: a single HQ↔vendor arrangement with branches as a
many-to-many "entities making use" — see Alternatives.)*

**(2) Mark a group-entity provider with a new nullable FK `provider_nodes.legal_entity_id`, NOT a new
`provider_node_kind` enum value.** A provider node with `legal_entity_id` set **is** an intra-group
(group-entity) provider — it back-references the HQ legal entity. This:
- is **purely additive** (one nullable column + index), avoiding `ALTER TYPE ... ADD VALUE` (which can't
  run in a transaction and complicates Drizzle migrations);
- gives a **deterministic dedup + traceability** key (findOrCreate by `(org, legal_entity_id)`), so HQ
  appears as a provider **once** even if its name collides with an external vendor;
- leaves the `kind` enum (`workspace | external`) untouched; a group provider is `kind = external` with
  `legal_entity_id` set (it is "external to the branch", internal to the group).

**(3) Guard (the invariant RTV-116 enforces at arrangement write time):**
- `arrangement_type = 'intra_group'` ⟹ the provider node **must** be a group provider
  (`legal_entity_id` set, pointing at an `is_group_entity` entity of the same org).
- `arrangement_type = 'external'` ⟹ the provider node **must not** be a group provider.
- Violations → `400` (`AppError`), before persistence. Entity isolation is unchanged (the consuming
  `legalEntityId` is the branch; `entityScopeCondition` still applies).

## Consequences

- **RTV-116** adds the column + migration, a `findOrCreateGroupProviderNode` resolver, and the guard as a
  pure, unit-tested core, then wires it into the arrangement write paths (intake services).
- **RTV-119** derives the HQ-node → Microsoft-node dependency edge automatically (the chain), so
  concentration rolls Microsoft up across entities (the group provider node is the join point).
- **RTV-118** links HQ's master `external` row to the branches' `intra_group` rows (B_02.03) — the
  `legal_entity_id` back-reference + a `master_arrangement_id` make that link derivable.
- The register's `_isIntraGroup` flag (`registerProjection` B_02) already keys off `arrangement_type`, so
  it is correct for the new rows with no projection change.

## Alternatives considered

- **Umbrella contract (one external HQ↔vendor arrangement, branches as B_04 "entities making use").**
  Fewer rows and closer to some real contracts, but it needs a true arrangement↔entity **many-to-many**
  that the star (one consuming entity per row) doesn't have — a larger schema departure — and it weakens
  per-entity register generation. Kept as a **documented variant** for the case where branches genuinely
  share one master contract with no intra-group reprovisioning; representable later via RTV-118's
  `master_arrangement_id` + a makes-use projection, without contradicting this ADR.
- **New `provider_node_kind = 'group'` enum value.** Cleaner semantically but requires `ALTER TYPE ADD
  VALUE` (non-transactional) and doesn't give the back-reference; the `legal_entity_id` FK subsumes it.

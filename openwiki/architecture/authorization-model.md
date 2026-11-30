---
type: concept
title: Authorization Model — roles, capabilities, SoD, isolation
description: >
  How Retrieva decides who can do what: a single role_assignments table → domain roles → capabilities via
  can(), with separation-of-duties (maker ≠ checker) on every material decision and row-level entity-scope
  isolation applied inside the repositories.
tags: [authorization, rbac, capabilities, sod, maker-checker, isolation, security]
sources:
  - repo://db/schema/roleAssignments.ts
  - repo://services/security/can.ts
  - repo://config/authz/capabilities.ts
  - repo://services/security/entityScope.ts
  - repo://services/authz/inviteRoleProvisioning.ts
  - repo://services/assessment/applyFindingDecision.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Authorization Model

Three layers: **who you are** (role assignments) → **what that lets you do** (capabilities) → **can you
see this row** (entity scope). On top sits **separation of duties** for material decisions.

## 1. role_assignments — the single source of truth

`repo://db/schema/roleAssignments.ts` (`role_assignments`) replaced three legacy role systems. One user
has many **scoped** assignments: `(user_id, scope_type, scope_id, role)`, unique per tuple.

- `scope_type = 'entity'` → `scope_id` = the organization id (v1: org = the top legal-entity scope).
- `role` is a **domain role** (`domain_role` enum, `repo://db/schema/enums.ts`):
  - **makers**: `analyst` (runs assessments), `procurement` (vendor/contract lifecycle).
  - **checkers**: `ict_risk_officer`, `legal`, `security_officer`, `dpo` (approve findings / accept risk,
    each owning a domain).
  - **attester**: `business_owner` (owns their own functions).
  - **admin / oversight**: `entity_admin`, `group_admin`, `group_risk`, `group_compliance`, `auditor`
    (read-only everywhere), `viewer`.
  - **external / machine**: `vendor_contact` (single-arrangement vendor portal), `service_evaluator`
    (a governed M2M identity — least-privilege; never inherits staff/admin).

New members get their base role materialized by `provisionInviteRoles`
(`repo://services/authz/inviteRoleProvisioning.ts`), called from BOTH join paths (accept-invite and
register-with-token) so they can't drift.

## 2. can() — capability resolution

`repo://services/security/can.ts`: `can(user, capability, { organizationId })` resolves the user's active
`role_assignments`, maps roles → capabilities via `repo://config/authz/capabilities.ts` (`roleGrants`), and
returns whether the capability is granted in a covering scope. Controllers gate on capabilities like
`finding:approve`, `risk:read`, `arrangement:edit`, `reportability:determine` — never on a raw `isAdmin`.

## 3. Entity scope — row-level isolation

`repo://services/security/entityScope.ts` builds a SQL condition (`entityScopeCondition`,
`legalEntityScopeCondition`) that every repository query ANDs in, so a user only ever reads/writes rows in
scopes they're assigned. Isolation is enforced **at the data layer**, not in controllers — see
[[data-layer]].

## 4. Separation of duties (the invariant)

Material decisions enforce **maker ≠ checker**. The canonical example is a finding decision
(`repo://services/assessment/applyFindingDecision.ts`), with three server-side gates **in order**:

1. **Role gate** — `can(finding:approve)` (a checker). The analyst who *drafted* the finding has
   `finding:create`, not `finding:approve`.
2. **Maker ≠ checker** — even a multi-role user cannot approve a finding **they** authored.
3. **Override reason** — approving against the AI's verdict requires a recorded justification.

The AI draft is preserved beside the human decision (reproducibility + audit). The same no-bypass pattern
governs the other [[../workflows/exception-queues|exception queues]] (risks, reconciliation cases routed to
their owning role, lifecycle `approve_onboarding` which also requires a pre-contract assessment, etc.).

## Gotchas for agents

- Don't add an endpoint that mutates a material record without a `can()` gate + (where applicable) an
  SoD check. A new inbox's decide-handler MUST gate on the owning role/capability (this was a real
  omission once — the reconciliation inbox initially had no gate).
- Capability changes go in `repo://config/authz/capabilities.ts`, not scattered in controllers.

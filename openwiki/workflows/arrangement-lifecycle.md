---
type: workflow
title: Arrangement Lifecycle
description: >
  The arrangement state machine (prospect → … → exited), the pre-contract onboarding gate that blocks
  activation until a due-diligence assessment has run, and the SoD on approval transitions.
tags: [lifecycle, state-machine, onboarding, due-diligence, sod, workflow-b]
sources:
  - repo://services/lifecycle/arrangementLifecycle.ts
  - repo://db/schema/enums.ts
  - repo://services/onboarding/onboardingDecision.ts
  - repo://modules/arrangements/arrangements.controller.ts
  - repo://modules/arrangements/arrangements.routes.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Arrangement Lifecycle

## States

`arrangement_lifecycle` enum (`repo://db/schema/enums.ts`):

```
prospect → due_diligence → active → under_review → remediation → (active)
                              │
                              └── active|under_review → exiting → exited
```

The legal transitions + guards are in `repo://services/lifecycle/arrangementLifecycle.ts`
(`canTransition`, `nextState`, `allowedTransitions`, `initialStatusForTrigger`). A **new** provider starts
`prospect` (pre-contract); an imported/existing one defaults `active`.

## Transitions (API)

`PATCH /api/v1/arrangements/:id/lifecycle { transition }`
(`repo://modules/arrangements/arrangements.routes.ts`). Named transitions include
`start_due_diligence`, `approve_onboarding`, `reject`, `start_review`, `resolve`, `start_exit`. **Approval
transitions are role-gated** (`transitionDenial` → 403 for non-checkers).

## The onboarding gate (Workflow B — new provider before contracting)

This is the key control. A prospect cannot jump to `active`:

1. `start_due_diligence` (maker: `analyst`) → `due_diligence`.
2. Set the signed contract terms via `PATCH /api/v1/arrangements/:id/contract` (the arrangement-scoped
   contract metadata — see [[../architecture/domain-model]]).
3. **A pre-contract assessment MUST run** ([[assessment-pipeline]]) — `approve_onboarding` is blocked with
   *"pre-contract conditions not met: assessment has not run yet"* until it does (DORA Art. 28(4) due
   diligence before contracting). The blockers are computed in
   `repo://services/onboarding/onboardingDecision.ts` (`activationBlockers`, `buildReadiness`).
4. `approve_onboarding` by a **checker** (e.g. `ict_risk_officer`) → `active`. A `business_owner`
   (attester) is *refused* ("management-body decision — a checker role is required").

## SoD + the human-decision invariant

Activation, resolution, and exit are **management-body decisions** gated on checker capabilities (see
[[../architecture/authorization-model]]). The lifecycle never auto-advances past a gate — it is the
state-machine embodiment of "humans own material decisions".

## Reassessment on change (Workflow C)

Ingesting new evidence on an `active` arrangement fires a fire-and-forget reopen
(`maybeReassessOnNewEvidence` in `repo://modules/arrangements/arrangements.controller.ts` →
`repo://services/lifecycle/reopenForReassessment.ts`), moving it to `under_review` so the change is
re-assessed. Contract/service changes also re-trigger [[cross-source-reconciliation]].

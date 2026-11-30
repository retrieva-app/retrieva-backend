---
type: concept
title: Exception Queues (the inbox pattern)
description: >
  Retrieva has several human-review inboxes that share one shape: AI/rules propose → a case is opened →
  a human with the right role acknowledges / resolves / dismisses. This page catalogs them and the shared
  routing + decision-queue aggregation.
tags: [exception-queue, inbox, findings, risks, remediation, routing, decision-queue, hitl]
sources:
  - repo://services/decisionQueue/decisionQueue.ts
  - repo://db/schema/findings.ts
  - repo://db/schema/risks.ts
  - repo://db/schema/ddqContradictions.ts
  - repo://db/schema/reconciliationCases.ts
  - repo://db/schema/registerCompletenessFindings.ts
  - repo://services/assessment/findingRouting.ts
  - repo://services/assessment/applyFindingDecision.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Exception Queues (the inbox pattern)

Every AI/rules output in Retrieva is a **proposal** that a human approves. They all follow one shape:
*opened → acknowledged / resolved / dismissed*, decided by a role, with the AI draft preserved for audit.
This is the operational face of the human-decision invariant.

## The inboxes

| Inbox | Table | Opened by | Decided by |
|---|---|---|---|
| **Assessment findings** | `repo://db/schema/findings.ts` | the assessment ([[assessment-pipeline]]) | checker (`finding:approve`, maker ≠ checker) |
| **Remediation risks** | `repo://db/schema/risks.ts` | approving a `non_compliant` finding | the routed risk owner |
| **DDQ contradictions** | `repo://db/schema/ddqContradictions.ts` | answer-vs-evidence cross-check | analyst |
| **Reconciliation cases** | `repo://db/schema/reconciliationCases.ts` | [[cross-source-reconciliation]] | the case's `routedRole` (or admin override) |
| **Completeness findings** | `repo://db/schema/registerCompletenessFindings.ts` | the Register completeness audit | analyst (data quality) |
| **Exit / amendment / discovery / surveillance** | respective schemas | those agents | the owning role |

## Routing

When an approved `non_compliant` finding opens a **risk**, it is routed to the owning party by control
domain (`repo://services/assessment/findingRouting.ts`): Security/Incident → `security_officer`;
Data Governance/Location → `dpo`; Service/SLA/Subcontracting/Termination/Audit/Regulatory → `legal`;
Governance/Third-Party/BCP/Monitoring → `ict_risk_officer` (default). A graduated **escalation** adds
`group_risk` for HIGH/CRITICAL on a CIF arrangement. The reconciliation inbox routes similarly (per the
rule's `routedRole`).

## The decision queue (aggregation)

`repo://services/decisionQueue/decisionQueue.ts` merges AI-drafted findings + open risks into ONE
cross-arrangement queue, prioritized by urgency (findings: 1 − confidence; risks: severity rank), each item
tagged with its `routedRole`. The frontend `decision-inbox` feature renders it.

## The no-bypass decision service

Finding decisions go through `repo://services/assessment/applyFindingDecision.ts` (also used by bulk
actions), which enforces the three SoD gates (role, maker≠checker, override-reason) and opens the risk —
so there is exactly one code path for a decision. New inboxes should reuse this discipline: **gate the
decide-handler on the owning role/capability** (see [[../architecture/authorization-model]]).

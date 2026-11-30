---
type: concept
title: API Surface
description: >
  How HTTP routes are organized and mounted, the single mount table that is the source of truth (and its
  OpenAPI drift guard), the auth/plan middleware chain, and the frontend feature surfaces that consume it.
tags: [api, routes, mount-table, openapi, middleware, auth, bff]
sources:
  - repo://app.ts
  - repo://openapi/mounts.ts
  - repo://middleware/auth.ts
  - repo://modules/arrangements/arrangements.routes.ts
  - repo://modules/reconciliation/reconciliation.routes.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# API Surface

## Mount table — the source of truth

Every router is mounted under `/api/v1/*` in `repo://app.ts`, and the authoritative list lives in
`repo://openapi/mounts.ts` (`API_MOUNTS: { prefix, router, tag, public? }[]`). The OpenAPI spec is derived
from this table, and an integration test asserts the two never drift (see [[testing]]). **Adding a router
means two edits: mount it in `app.ts` AND register it in `openapi/mounts.ts`.**

## The middleware chain (typical)

`optionalAuth`/`authenticate` → `requireActivePlan` → `setEntityContext` (or `setTenantContext`) → router.

- **auth** (`repo://middleware/auth.ts`) — verifies the JWT (HS256, iss `rag-backend`, aud `rag-api`).
- **requireActivePlan** — 402 unless the org plan is `active`/`trialing`/`internal`.
- **setEntityContext** — establishes the RTV-54 isolation scope used by the repositories
  ([[../architecture/authorization-model]]).

## Feature modules (selected)

16 API modules under `modules/*` + a dozen `routes/*`. The business-critical ones:

| Prefix | Module | Wiki |
|---|---|---|
| `/api/v1/arrangements`, `/api/v1/arrangement-graph` | arrangements (+ graph CRUD, contract PATCH, evidence ingest) | [[../architecture/domain-model]], [[../workflows/arrangement-lifecycle]] |
| `/api/v1/assessment-runs`, `/api/v1/arrangements/:id/findings` | arrangementAssessment | [[../workflows/assessment-pipeline]] |
| `/api/v1/reconciliation` | reconciliation | [[../workflows/cross-source-reconciliation]] |
| `/api/v1/register`, `/api/v1/register-completeness` | register, completeness | [[../workflows/register-of-information]] |
| `/api/v1/reportability` | reportability (dashboard, audit-pack) | [[../workflows/register-of-information]] |
| `/api/v1/concentration`, `/api/v1/exit-strategy`, `/api/v1/surveillance`, `/api/v1/amendments`, `/api/v1/ddq-contradictions`, `/api/v1/decision-queue` | the agent inboxes | [[../workflows/exception-queues]] |

## Response envelope

Handlers use `sendSuccess(res, code, msg, data)` / `sendError(res, code, msg)` (`utils/`), so responses are
`{ status, message, data }`. `catchAsync` wraps handlers for error propagation.

## Frontend consumers

The Next.js BFF (`retrieva/frontend/src/features/*`) has ~20 feature slices that map onto these
endpoints — e.g. `arrangements`, `assessment-runs`, `decision-inbox`, `register`, `audit-readiness`,
`concentration`, `exit-strategy`, `risk-register`, `surveillance`, `command-center`. A reconciliation-inbox
UI is not yet built (API only).

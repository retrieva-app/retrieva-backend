---
type: runbook
title: Testing
description: >
  The Retrieva test strategy — vitest with pure-unit + testcontainer-backed integration tests, the layered
  pyramid, and how to run subsets. ~2,400 tests across ~211 files.
tags: [testing, vitest, testcontainers, integration, unit, pyramid, postgres17]
sources:
  - repo://package.json
  - repo://tests/integrationtest/pgSetup.js
  - repo://tests/integrationtest/db.integration.test.js
  - repo://tests/integrationtest/openapi.integration.test.ts
  - repo://tests/unittest/reconciliationRules.unit.test.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Testing

## Runner + scope

**Vitest** (`repo://package.json`): `npm test` (= `vitest run`) runs the whole suite — **~2,400 tests over
~211 files**. Subsets:

```bash
npm run test:unit                     # tests/unittest — pure, fast, no infra
npm run test:integration              # tests/integrationtest — real Postgres via testcontainer
npx vitest run tests/unittest/<file>  # one file
npx tsc --noEmit                      # L0 typecheck (always run before a PR)
```

## The layers

- **L0 static** — `tsc --noEmit` + eslint.
- **L1 unit** (`tests/unittest/*`) — pure logic, collaborators mocked. The deterministic cores are unit
  tested directly (e.g. `repo://tests/unittest/reconciliationRules.unit.test.ts`,
  the clause-pack, register projection golden file).
- **L2 integration** (`tests/integrationtest/*`) — a **real Postgres** via a testcontainer
  (`repo://tests/integrationtest/pgSetup.js`, pinned `postgres:17-alpine`; reuses `DATABASE_URL` if set).
  Includes the Drizzle plumbing proof (`repo://tests/integrationtest/db.integration.test.js`, which asserts
  a **`>= 17`** engine floor) and the OpenAPI drift guard.
- **L3+ contract / E2E** — the OpenAPI spec-completeness guard (below); live smoke is run against the dev
  deployment.

## Two gotchas every agent hits

1. **OpenAPI drift guard** (`repo://tests/integrationtest/openapi.integration.test.ts`): asserts that
   **every router mounted on the app is registered in the mount table**. If you add a router in
   `repo://app.ts`, you MUST also add it to `repo://openapi/mounts.ts` or this test fails. See
   [[api-surface]].
2. **Mocking an LLM default path**: the service resolves its prompt via `promptManager` → `getLangfusePrompt`
   (from `config/tracing.js`) before calling the model. A test that mocks only `config/llmProvider.js` but
   not `config/tracing.js` will leave `getLangfusePrompt` undefined; the prompt resolver's **Git fallback**
   now absorbs that (hardened — see [[../integrations/llm-gateway-and-prompts]]), so the `invoke` mock is
   reached.

## Determinism

Pure rule engines take an injectable `now` so time-based checks are deterministic
(reconciliation, completeness contract-expiry). Prefer adding logic to a pure function + unit-testing it,
over testing through the HTTP layer.

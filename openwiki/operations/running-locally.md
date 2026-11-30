---
type: runbook
title: Running Locally
description: >
  How Retrieva runs on a developer machine: the shared-infra data/gateway stack + the Retrieva
  compose (backend, worker, frontend, crew), the env, and the Postgres 17 engine.
tags: [operations, local, docker-compose, shared-infra, env, postgres17, worker]
sources:
  - repo://index.ts
  - repo://db/migrate.ts
  - repo://config/db.ts
  - repo://package.json
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Running Locally

## Two compose stacks

Retrieva consumes shared local infrastructure (a mono-Mac twin of the platform), then runs its own apps.

1. **shared-infra** (`cloudplateform/shared-infra/docker-compose.yml`) — the shared data + gateway tier:
   **Postgres 17**, Qdrant, Redis, LiteLLM gateway, OTel collector, and (opt-in profile `ingest`) the
   **Indra** OCR service. Started with `make infra-up`.
2. **Retrieva** (`cloudplateform/RNCP39583/docker-compose.shared.yml`) — the product: **backend**,
   **worker** (BullMQ — [[../integrations/async-jobs]]), **frontend**, **crew**. Backend + worker reuse one
   image + env (a YAML anchor `*backend-env`). Started with `make retrieva-up` (shared mode) or the compose
   directly.

The apps join the `shared-infra-net` external network and point at `postgres:5432`, `qdrant:6333`,
`redis:6379`, `litellm:4000`, `indra:8000`.

## Boot sequence (backend)

`repo://index.ts` runs `runMigrations()` (`repo://db/migrate.ts`) against `DATABASE_URL` **before**
starting Express, so the schema is always current on boot. `repo://config/db.ts` binds the Drizzle client
to the schema barrel.

## Key env (backend)

- `DATABASE_URL`, `REDIS_URL`, `QDRANT_URL` — the data engines.
- `LITELLM_BASE_URL` / `LITELLM_API_KEY`, `LLM_MODEL`, `EMBEDDING_*` (+ `EMBEDDING_VECTOR_SIZE`) — the LLM
  gateway ([[../integrations/llm-gateway-and-prompts]]).
- `CREW_A2A_ENABLED` / `CREW_A2A_URL` — the assessment crew ([[../workflows/assessment-pipeline]]).
- `INDRA_URL` — the OCR backend ([[../workflows/evidence-ingestion-rag]]).
- `LANGFUSE_*` — prompt management + tracing.
- `R2_*` — evidence object storage ([[../integrations/object-storage]]).
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY` — auth + at-rest encryption.

## Postgres 17 note

The engine is **PostgreSQL 17** (dev/prod parity; prod = CNPG 17). A *major* upgrade is not an image swap —
a `pg_data` volume initialized by an older major won't start under 17. The supported path is a logical
**dump → fresh volume → restore** (`pg_dumpall` from the old major, `docker volume rm`, up on the new image,
`psql < dump.sql`).

## Gotchas for agents

- Run the **worker** or async jobs never execute.
- The `/auth/login` endpoint is **rate-limited**; for scripted/dev access, mint a JWT locally with
  `JWT_ACCESS_SECRET` (HS256, iss `rag-backend`, aud `rag-api`) instead of hammering login.

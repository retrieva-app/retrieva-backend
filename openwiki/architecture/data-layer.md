---
type: concept
title: Data Layer — Drizzle, migrations, repositories
description: >
  How Retrieva persists and queries data: Drizzle ORM over Postgres 17, a generated-migration flow, a
  repository layer that owns all SQL and injects entity-scope isolation, plus Qdrant (vectors), Redis
  (queues/cache), and Cloudflare R2 (files).
tags: [data-layer, drizzle, postgres, migrations, repositories, qdrant, redis]
sources:
  - repo://drizzle.config.js
  - repo://db/migrate.ts
  - repo://db/schema/index.ts
  - repo://repositories/drizzle/BaseDrizzleRepository.ts
  - repo://repositories/index.ts
  - repo://config/db.ts
  - repo://services/assessment/arrangementRag.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Data Layer

## Postgres + Drizzle

- **ORM**: Drizzle (`drizzle-orm`), schema in `repo://db/schema/*.ts` (41 tables), barrel
  `repo://db/schema/index.ts`. The client binds the barrel in `repo://config/db.ts`.
- **Target engine**: PostgreSQL **17** (dev/prod parity; prod = CNPG 17). The integration testcontainer
  and the version assertion are pinned to 17 — see [[../operations/testing]].

### Migration flow (generated, reviewable)

`repo://drizzle.config.js` → `out: ./db/migrations`, `schema: ./db/schema/index.ts`, `strict: true`.

```bash
# 1. edit db/schema/*.ts
npm run db:generate -- --name <slug>   # drizzle-kit diffs schema → a reviewable SQL file in db/migrations/
# 2. applied automatically at boot by runMigrations() (repo://index.ts → repo://db/migrate.ts)
npm run db:migrate                      # or manually
```

Migrations are **committed SQL** (cert defensibility). The journal is `db/migrations/meta/_journal.json`.
At the time of writing the head is migration `0040` (provider country). Adding a column is additive +
nullable by convention (non-destructive).

## Repository layer — all SQL lives here

Controllers/services never write raw SQL; they call **repositories** (`repo://repositories/drizzle/*`),
exported as singletons from `repo://repositories/index.ts` (e.g. `arrangementRepository`,
`reconciliationRepository`). `repo://repositories/drizzle/BaseDrizzleRepository.ts` provides
`find`/`findOne`/`create`/`updateById`/`updateWhere`/`deleteById` over one table.

**The isolation invariant**: intent-named methods AND in `entityScopeCondition(...)` /
`legalEntityScopeCondition(...)` so every read/write is tenant + entity scoped (see
[[authorization-model]]). When you add a repository method that returns rows, it MUST carry the scope
condition — omitting it is a data-isolation bug.

## Qdrant — per-arrangement evidence vectors

`repo://services/assessment/arrangementRag.ts`: each arrangement's ingested evidence is chunked + embedded
into a **per-arrangement Qdrant collection** (`arrangement_<id>`), with deterministic point IDs
(`contentHash(arrangementId:fileName:chunkIndex)`) so re-ingest is idempotent and findings can cite a
stable chunk. The embedding dimension must match the collection (`EMBEDDING_VECTOR_SIZE`). See
[[../workflows/evidence-ingestion-rag]].

## Redis / BullMQ

Redis backs BullMQ queues (async jobs) + caching. The queues are drained by the separate worker process —
see [[../integrations/async-jobs]].

## Cloudflare R2 (S3-compatible)

Evidence **source documents** are retained in object storage (DORA audit needs the original, not just the
extracted text). `repo://config/storage.ts` prefers R2 (falls back to DigitalOcean Spaces). See
[[../integrations/object-storage]].

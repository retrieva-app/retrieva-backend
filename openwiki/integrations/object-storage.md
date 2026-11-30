---
type: concept
title: Object Storage (Cloudflare R2)
description: >
  Evidence source documents are retained in S3-compatible object storage (Cloudflare R2, falling back to
  DigitalOcean Spaces) so DORA audits have the original document, not just extracted text.
tags: [storage, r2, s3, evidence, retention, dora]
sources:
  - repo://config/storage.ts
  - repo://modules/arrangements/arrangements.controller.ts
  - repo://db/schema/evidence.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Object Storage (Cloudflare R2)

## Why

A DORA audit requires retaining the **source** document (contract / SOC report / DPA), not only its
extracted text. Historically the arrangement-evidence ingest indexed text to Qdrant but **discarded the
file** (`storage_key` was a TODO), and the storage config pointed at an unconfigured backend. That is
fixed: the raw file is now persisted on ingest.

## The abstraction

`repo://config/storage.ts` is an S3-compatible helper with backend auto-selection (first configured wins):

1. **Cloudflare R2** (`R2_ENDPOINT`/`R2_BUCKET`/`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`, region `auto`) —
   preferred.
2. **DigitalOcean Spaces** (`DO_SPACES_*`) — fallback.
3. Neither configured → `isStorageConfigured()` is false and uploads **no-op gracefully**.

Helpers: `uploadFile(key, buffer, mime)`, `downloadFileStream(key)`, `deleteFile(key)`, and key builders
`buildEvidenceKey(orgId, arrangementId, fileName)` →
`organizations/<org>/arrangements/<id>/evidence/<ts>_<name>`.

## Wiring

On `POST /arrangements/:id/evidence/ingest`
(`repo://modules/arrangements/arrangements.controller.ts`): after the text is indexed, if storage is
configured the raw buffer is uploaded to R2 and the returned key is stored on the evidence row
(`storage_key`, `repo://db/schema/evidence.ts`). It's **best-effort** — a storage error is logged and the
ingest still succeeds (the text is already indexed). See [[../workflows/evidence-ingestion-rag]].

## Isolation

Keys are prefixed `organizations/{orgId}/...` to keep tenants separate within the shared bucket.

## Agent notes

- R2 is S3-compatible, so the AWS SDK `S3Client` works unchanged against the R2 endpoint with region
  `auto`.
- A scoped R2 token may not be able to `ListBuckets` — target `s3://<bucket>/...` directly.

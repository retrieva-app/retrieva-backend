---
type: workflow
title: Evidence Ingestion & Per-Arrangement RAG
description: >
  How a vendor document becomes searchable evidence: upload → parse (Indra OCR / Docling / local) →
  chunk + embed into a per-arrangement Qdrant collection → retain the source file in object storage, so
  the assessment can cite grounded spans.
tags: [evidence, ingestion, rag, qdrant, ocr, indra, docling, r2, citations]
sources:
  - repo://services/fileIngestionService.ts
  - repo://config/documentConversion.ts
  - repo://services/assessment/arrangementRag.ts
  - repo://modules/arrangements/arrangements.controller.ts
  - repo://middleware/fileUpload.ts
  - repo://config/storage.ts
  - repo://db/schema/evidence.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Evidence Ingestion & Per-Arrangement RAG

## The path

`POST /api/v1/arrangements/:id/evidence/ingest` (field `contract`, multipart) →
`ingestArrangementEvidence` (`repo://modules/arrangements/arrangements.controller.ts`):

```
upload ─▶ fileFilter ─▶ parseFile ─▶ indexArrangementText ─▶ (R2 retain) ─▶ evidence row
         (ext+MIME)   (→ Markdown)   (chunk+embed→Qdrant)   (storage_key)   (deduped by hash)
```

1. **Upload filter** (`repo://middleware/fileUpload.ts`) — allows pdf/xlsx/docx/images/txt/md. Text
   extensions are accepted even when the client sends `application/octet-stream` (browsers mislabel
   `.md`/`.txt`); binary types still require a matching MIME.
2. **Parse → Markdown** (`repo://services/fileIngestionService.ts` → `repo://config/documentConversion.ts`):
   - digital PDF/Office → local parsers (pdf-parse / xlsx / mammoth) or the conversion service;
   - scans/images/complex PDFs → **OCR**. The conversion backend is pluggable: when `INDRA_URL` is set,
     **Indra** (datalab-to, CPU-only, in-perimeter) is used (`convertViaIndra`), replacing the legacy
     in-cluster markitdown/Docling path; `isIndraEnabled()` short-circuits `convertToMarkdown` +
     `convertViaDocling`. Falls back to local pdf-parse if the service is down (degraded, non-blocking).
   - plain text/markdown → decoded UTF-8 directly.
3. **Chunk + embed → Qdrant** (`repo://services/assessment/arrangementRag.ts`, `indexArrangementText`):
   per-arrangement collection `arrangement_<id>`, deterministic point IDs
   (`contentHash(arrangementId:fileName:chunkIndex)`) → idempotent re-ingest + stable citation refs. The
   embedding dim MUST equal the collection's (`EMBEDDING_VECTOR_SIZE` — e.g. 1536 for Azure
   text-embedding-3-small; `getVectorSize` honors the override because the gateway model name is an alias).
4. **Retain the source file** → object storage (R2) with `storage_key` set
   (`repo://config/storage.ts`, `buildEvidenceKey`), best-effort (a storage outage doesn't fail the
   ingest). DORA requires retaining the *original* document, not just the extracted text. See
   [[../integrations/object-storage]].
5. **Evidence row** (`repo://db/schema/evidence.ts`) — deduped by content `hash`; two-tier scope
   (provider-global | arrangement-local).

## How findings cite it

The assessment ([[assessment-pipeline]]) semantic-searches the arrangement collection; each verdict's
`citations` are the retrieved `{source, snippet}` spans (deterministic). So **evidence traceability** runs
from a finding → its cited span → the Qdrant chunk → the retained source file.

## Gotchas for agents

- The two ingest endpoints both call `parseFile` → `indexArrangementText`; the clause **gap-check**
  (`/contract-clauses/gap-check`) reuses the same upload middleware.
- Changing the embedding model ⇒ the Qdrant collection dimension changes ⇒ old collections mismatch. Set
  `EMBEDDING_VECTOR_SIZE` to the real dim.

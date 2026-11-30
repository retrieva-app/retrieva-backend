---
type: concept
title: Async Jobs (BullMQ worker tier)
description: >
  The web process only ENQUEUES jobs; a separate worker process drains the BullMQ queues. Without the
  worker, queued work (the register-completeness audit, evidence-staleness reminders) never runs.
tags: [async, bullmq, redis, worker, queues, completeness, reminders]
sources:
  - repo://workers/index.ts
  - repo://services/completeness/enqueue.ts
  - repo://modules/completeness/completeness.controller.ts
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Async Jobs (BullMQ worker tier)

## Two processes

- **web** (`npm start` → `repo://index.ts`) — the HTTP API. It **enqueues** jobs onto Redis/BullMQ.
- **worker** (`npm run workers` → `repo://workers/index.ts`) — consumes the queues and does the work.

They run as **separate processes/containers** sharing the same image + env. **If the worker isn't
running, enqueued jobs sit `queued` forever** — e.g. the register-completeness audit
(`repo://services/completeness/enqueue.ts`, API `repo://modules/completeness/completeness.controller.ts`)
stays `queued` and never produces findings. (This was a real local-stack gap: the shared compose had no
worker service.) See [[../operations/running-locally]].

## What runs async

- **Register-completeness audit** — deterministic data-quality scan → the completeness inbox
  ([[../workflows/exception-queues]]).
- **Evidence-staleness reminders** — flag aged evidence + notify.
- Other fire-and-forget background work queued by the services.

## What is NOT on this tier

The **assessment** `gap` node runs via the StateGraph + A2A crew (an HTTP call), not BullMQ — so the
assessment works without the worker (it's async within the request's graph run, resumed via
`/assessment-runs/:id/resume`). See [[../workflows/assessment-pipeline]]. Reconciliation runs **inline**
(deterministic, synchronous).

## Agent notes

- Adding a background job = produce to a queue in a service + add a consumer in `workers/`. Verify the
  worker is actually deployed (compose/k8s) or the job silently never runs.
- Locally you can run the worker inside the backend container: `docker exec -d <backend> sh -c "cd /app &&
  npm run workers"`, or (preferred) via the `worker` compose service.

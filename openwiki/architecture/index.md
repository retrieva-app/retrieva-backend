---
type: index
title: Architecture
description: Index of the architecture concepts — system overview, the arrangement domain model, the
  authorization model, and the data layer.
tags: [architecture, index]
generated: { by: "claude-opus-4-8/openwiki", at: "2026-11-29T00:00:00Z" }
---

# Architecture

- [[overview]] — the three containers (backend / BFF / crew), runtime, request path, AI orchestration.
- [[domain-model]] — the arrangement **star schema** = the DORA regulated fact; dimensions; RT.02.01.
- [[authorization-model]] — `role_assignments` + capabilities (`can()`) + domain roles + SoD + entity scope.
- [[data-layer]] — Drizzle ORM, migrations, the repository layer, Postgres / Qdrant / Redis / R2.

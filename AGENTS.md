# AGENTS.md — retrieva-backend

<!-- OPENWIKI:START -->
## Project wiki (read first)

This repo has an agent-optimized wiki at [`openwiki/`](./openwiki/index.md) (Open Knowledge Format v0.2).
**Consult it before grepping the 611-file codebase** — it maps the architecture, domain model, workflows,
integrations, and operations, with claims grounded in `repo://<path>` source references.

Start at [`openwiki/index.md`](./openwiki/index.md). Jump points:

- **Architecture** — [overview](./openwiki/architecture/overview.md) ·
  [domain model (the arrangement star)](./openwiki/architecture/domain-model.md) ·
  [authorization (roles/capabilities/SoD)](./openwiki/architecture/authorization-model.md) ·
  [data layer](./openwiki/architecture/data-layer.md)
- **Workflows** — [AI assessment pipeline](./openwiki/workflows/assessment-pipeline.md) ·
  [arrangement lifecycle](./openwiki/workflows/arrangement-lifecycle.md) ·
  [evidence ingestion + RAG](./openwiki/workflows/evidence-ingestion-rag.md) ·
  [cross-source reconciliation](./openwiki/workflows/cross-source-reconciliation.md) ·
  [Register of Information](./openwiki/workflows/register-of-information.md) ·
  [exception queues](./openwiki/workflows/exception-queues.md)
- **Integrations** — [LLM gateway & prompts](./openwiki/integrations/llm-gateway-and-prompts.md) ·
  [object storage](./openwiki/integrations/object-storage.md) ·
  [async jobs](./openwiki/integrations/async-jobs.md)
- **Operations** — [running locally](./openwiki/operations/running-locally.md) ·
  [testing](./openwiki/operations/testing.md) ·
  [API surface](./openwiki/operations/api-surface.md)

### Non-negotiable invariants (enforced in code)

1. **Human-decision invariant** — AI proposes; a human with the right capability approves via an exception
   queue (maker ≠ checker). Never auto-apply a material/regulatory decision.
2. **Isolation at the data layer** — every repository read/write carries the entity-scope condition.
3. **Add a router ⇒ register it in `openapi/mounts.ts`** (the drift guard test enforces this).
4. **LLM features** — call `createLLM().invoke(...)` + a `promptManager` resolver with a Git fallback; never
   a provider SDK directly.

> Keep the wiki current: when a change makes a cited source materially wrong, update the relevant
> `openwiki/` page (and bump its `generated.at`). Scope/maintenance rules: `openwiki/INSTRUCTIONS.md`.
<!-- OPENWIKI:END -->

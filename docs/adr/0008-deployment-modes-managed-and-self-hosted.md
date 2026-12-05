# ADR-0008 — Deployment modes: managed SaaS and self-hosted (sovereign) from one artifact

- **Status:** **Accepted.** The self-hostable *capability* exists today; the managed-SaaS *commercial
  wrapper* (self-serve signup, billing, provisioning, SLA) is deferred, not yet built.
- **Date:** 2026-12-05
- **Area:** Product positioning + runtime configuration (the LLM/embedding gateway, the data-of-record
  stores, object storage), build/release (one promoted artifact), docs.
- **Builds on:** Product principle **Clause 4 — Sovereignty & self-hostable by design**
  (`documentation/traditional-docs/docs/product-principles.md`) · the runtime-config discipline (no baked
  `NEXT_PUBLIC_*`, one image dev→prod) · ADR-0006 (AI-native orchestration — the LLM is a boundary, not a
  core) · the LLM-gateway abstraction (`config/llmProvider.ts`, `config/embeddings.ts`).

## Context

Retrieva's buyers are EU financial entities bound by DORA. The incumbents in third-party-ICT /
compliance tooling are **US-headquartered, SaaS-only**: the customer's vendor graph, contracts, and
Register of Information live in a foreign-hosted multi-tenant cloud. For a regulated European entity that
is ironic — the DORA register (a sensitive map of its ICT dependencies) sitting on a foreign third party
is *itself* a concentration + data-residency exposure a supervisor can question.

We therefore need an explicit, durable decision on **how Retrieva is deployed to a customer**, so that
sales, docs, and engineering share one answer and no future feature quietly closes the door on
self-hosting. The question is not hypothetical: the app already runs standalone under
`docker compose` and talks to models only through a configurable gateway endpoint — the capability is
real, it just needs to be named and protected.

## Decision drivers

1. **Sovereignty as a differentiator (Clause 4)** — a SaaS-only incumbent structurally cannot offer "your
   data stays on your infrastructure, in your jurisdiction." We can; it must be a first-class, supported
   target, not a best-effort side-effect.
2. **One product, not a fork** — maintaining two codebases (a "cloud edition" and an "on-prem edition")
   is how such products rot. The two modes must be the *same* artifact, differentiated only by config.
3. **DORA faithfulness** — the compliance tool must not become the compliance problem; data residency and
   "where does my register live?" must be answerable by deployment, not a trust-us clause.
4. **Honest scope** — we must not claim a turnkey SaaS we haven't built, nor imply "everything runs local
   by default" when the default gateway routing targets managed models for quality.

## Decision

**Retrieva supports two deployment modes, produced from a single promoted artifact and distinguished
only by runtime configuration — never by a code fork.**

**(1) Mode A — Managed SaaS (Retrieva-operated).** Retrieva runs the artifact as a multi-tenant hosted
service in an EU region. The customer gets zero-ops onboarding; isolation is the same data-layer
entity/workspace scoping used everywhere (RTV-54). *This is the capability; the commercial wrapper
(signup/billing/SLA) is deferred — see Status.*

**(2) Mode B — Self-hosted (customer-operated, sovereign).** The customer runs the *same* containers
(Express API, Next.js BFF, Postgres, Qdrant, Redis, optional S3-compatible object store) on infrastructure
they own — one `docker compose`, their own Kubernetes, or an EU cloud account they control. The **data of
record stays in stores the customer provisions**:
- Postgres SoR — `DATABASE_URL` read **at call time, never baked** (`config/db.ts`; the pool throws if
  unset, so the connection is a deployment input);
- per-arrangement evidence vectors — Qdrant;
- source documents — an S3-compatible store selected from env (R2 → DO Spaces) that **gracefully no-ops
  when neither is set** (`config/storage.ts`).

**(3) Inference is a swappable boundary in both modes.** The app carries **no per-provider SDK**; chat
targets one OpenAI-compatible gateway endpoint from env (`LITELLM_BASE_URL`; `config/llmProvider.ts`) and
embeddings default to self-hosted Ollama (`EMBEDDING_PROVIDER=ollama`, `config/embeddings.ts`). A
self-hosted customer can therefore pin inference to an EU-sovereign managed model, an EU provider, or
**fully local models** — up to an **air-gapped / no-egress profile** (deterministic rules + local models +
local storage) — without a code change.

**(4) One artifact, config-only difference (the invariant).** The managed and self-hosted deployments run
the *identical* image (the same one Kargo promotes dev→prod). There is **no build flag, edition, or
feature fork** that separates them — only env/secrets and which gateway + stores they point at.

## Consequences

- **Engineering invariant (enforced going forward):** a new feature **must not** introduce a *mandatory*
  dependency on a single foreign-hosted SaaS for the data of record, and **must not** hardcode a provider
  endpoint. External services stay **optional + swappable behind env**, and the product degrades
  gracefully without them (same discipline as the LLM gateway, the object-storage no-op, and the Indra
  OCR fallback). This is grounded as an OpenWiki agent invariant
  (`openwiki/architecture/overview.md` → claim `overview.sovereign-data`;
  `openwiki/integrations/llm-gateway-and-prompts.md` → claim `gateway.swappable-boundary`).
- **Docs answer residency, not a sales call** — "where does my register live?" and "can I run this
  air-gapped?" are answered in the product docs (Clause 4 + the deployment pages).
- **Deferred work (named, not hidden):** the Mode-A commercial wrapper — self-serve signup, metering /
  billing, tenant provisioning automation, a published SLA, and the managed-ops runbook — is a separate
  build. The *technical* capability for both modes exists now; the go-to-market layer for Mode A does not.
- **Multi-tenant isolation is mode-independent** — the entity/workspace data-layer scoping (RTV-54) holds
  whether Retrieva operates the tenant or the customer does, so Mode A's multi-tenancy is not a special
  code path.

## Alternatives considered

- **SaaS-only (match the incumbents).** Simplest to operate and the fastest commercial path, but it
  *forfeits the single clearest differentiator* for a DORA buyer and makes the tool a data-residency risk
  under the regulation it serves. Rejected — sovereignty is the wedge (Clause 4).
- **Two editions / a hard fork (a "cloud edition" and an "on-prem edition").** Lets each edition optimise
  independently, but doubles maintenance, drifts quickly, and contradicts the one-image dev→prod model.
  Rejected in favour of one artifact + config (decision (4)).
- **Self-hosted-only (no managed offering ever).** Maximally sovereign but closes off the zero-ops buyer
  segment and a recurring-revenue model. Rejected — Mode A stays a first-class target; only its
  *commercial wrapper* is deferred.
- **"Fully local by default" (no managed-model egress out of the box).** Honest-sounding but degrades
  default answer quality (local models underperform managed frontier models on nuanced Art. 28–30
  reasoning). Rejected — the default routes to managed EU models; the *customer can* pin local/sovereign.
  That optionality — app + data sovereign, inference swappable to sovereign — is the moat, stated as the
  "Honest scope" caveat in Clause 4.

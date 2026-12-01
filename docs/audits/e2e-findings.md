# Retrieva E2E — Findings & Bugs

**Scope:** end-to-end acceptance run of the DORA third-party-ICT platform against a realistic tenant and
**six real providers** (AWS / Azure / GCP / OpenAI / Cloudflare / Stripe), exercising the three DORA
workflows — **A** existing providers, **B** a new provider before contracting, **C** ongoing
monitoring / service change — plus the **exit strategy** path, with the full set of nine domain-role
users so separation-of-duties (maker ≠ checker) is testable.

**Tenant:** ACME Insurance (E2E) `5f478ebc…` · **Method:** live API against the running dev stack
(stdlib harness minting per-role JWTs; authz from `role_assignments`). **Severity:** 🔴 high · 🟠 medium ·
🟡 low · ✅ fixed in this session. This is cahier-de-recettes / MCO evidence for the product.

## F0 ✅ Evidence source documents were never persisted (DORA audit gap)
The arrangement-evidence ingest only indexed extracted text to Qdrant; `storageKey` was a "wire later"
TODO, and `config/storage.ts` pointed at **DigitalOcean Spaces** (unconfigured locally) while the **R2**
creds sat unused → raw contracts/SOC/DPAs were discarded. DORA requires retaining the SOURCE document.
**FIXED:** `config/storage.ts` now prefers R2 (S3-compatible); ingest persists the raw file to the shared
R2 bucket (`organizations/<org>/arrangements/<id>/evidence/…`) + sets `storageKey`. Proven: 10/10 files
in R2, `storageKey=SET`.

## F1 ✅ `createProvider` captured only name+tier (no LEI/country) — FIXED this session
`POST /arrangement-graph/providers` ignores LEI/country, which RT.02.01 (B_05) and the reconciliation
engine require. A provider created through the API/UI has no LEI → `provider_lei_missing` would fire for
EVERY API-created provider, and the residency check has no country to compare. Had to backfill
LEI/country/workspace via SQL in the seed. **FIXED:** added `provider_nodes.country` (migration 0040); `createProvider` now captures `lei`+`country` (with backfill of nulls on re-create). Verified: new provider stores both; register B_05 country-gaps 6→0.

## F2 ✅ Art.30 gap-check scored a COMPLETE contract 0-"covered" — FIXED this session
`POST /arrangements/:id/contract-clauses/gap-check` on a fully-drafted 10/10 Art.30 contract (Stripe)
returned `covered: 0, weak: 5, missing: 8`; GCP (4/10) returned `covered: 0, weak: 2, missing: 6`.
Root: `coverageRatio ≥ 0.5` of the control library's `clauseMatchPatterns`; realistic legal prose rarely
hits a majority of the specific signal phrases, so genuine clauses read as "weak" and a complete contract
reads as mostly-missing. Over-reports gaps → legal is told a compliant contract is non-compliant.
**FIXED:** replaced brittle exact-substring matching with **token-subset** matching (all significant words of a signal present → survives "ISO/IEC 27001:2022" vs "ISO 27001", "the", word order), covered when ratio≥0.4 OR ≥2 signals. Verified: complete Stripe contract 0→**8 covered**; GCP partial = 1 covered/5 missing (correct differentiation). 6/6 clause-pack unit tests still pass.

## F3 ✅ Reconciliation inbox had NO SoD/role gate (FIXED this session)
`PATCH /api/v1/reconciliation/:id` only checks `authenticate` — an **analyst (a maker)** resolved a case
**routed to `dpo`** with no 403, unlike the findings inbox which gates on `finding:approve` + maker≠checker.
A DORA exception queue whose cases are "routed to the responsible people" must not let anyone close
anyone's case. **Flaw in the gap-2 feature I built this session.** Fix: gate `decideReconciliationCase`
on a checker capability (mirror findings) and ideally require the caller to hold the case's `routedRole`
(or an admin/risk-officer override). **FIXED:** `decideReconciliationCase` now requires the caller to hold the case's `routedRole` (incl. maker roles like `procurement` for their own cases) or an override role (entity_admin/group_admin/group_risk). Verified live: analyst→dpo-case 403, dpo/procurement→own 200, admin→any 200.

## F4 ✅ RoI register B_05 "Country of provider" always a gap — FIXED this session
The register projects provider country from `provider_nodes.country` (a column that doesn't exist), so
B_05 shows "Country of provider" MISSING for all 6 providers even though the country IS known (it lives
on the linked `workspace`, which is what the reconciliation engine reads). Same split as F1. **FIXED:** `provider_nodes.country` added + captured (F1); B_05 reads it; reconciliation prefers node country (falls back to workspace). Verified: country-of-provider gaps 6→0.

## F5 ✅ Shared stack had no worker tier → async jobs (completeness, reminders) never ran
`docker-compose.shared.yml` runs the backend web process only; BullMQ-queued jobs (register-completeness
audit, evidence-staleness reminders) sat `queued` forever. **FIXED for the E2E** by starting
`npm run workers` in the backend container; completeness then ran (`succeeded`, 9 findings incl. the
gap-1 `contract_expiry` driven by the arrangement's own contract end). **PERMANENT FIX SHIPPED:** a
`worker` service (backend image, `command: npm run workers`, backend env via YAML alias) is now part of
`docker-compose.shared.yml`, so the async tier (completeness audits, evidence-staleness reminders,
surveillance signals) runs with the stack. Gotcha found while finishing it: the backend image bakes an
HTTP healthcheck (`GET :3007/health`) and a worker serves no HTTP → the probe failed → a **false
"unhealthy"** even though jobs processed fine; fixed with `healthcheck: {disable: true}` on the worker
service (liveness = "the BullMQ consumer is up", covered by `restart: unless-stopped`). Verified: worker
"Up" (no health suffix), Completeness + Surveillance workers started, Redis ready.

## Positive results (working E2E)
- **Completeness audit:** 9 findings (contract_expiry [gap-1 end date], inconsistent_flag [CIF], missing/
  invalid LEI, 5 unmapped sub-chains) — deterministic, no LLM, once the worker was running.
- **RoI register:** B_02 now carries the gap-1 contract columns (end date/notice) per arrangement.
- **Reconciliation engine:** 7 cases across 6 real providers, each routed to the correct role
  (dpo←residency, legal←contract-end, ict_risk_officer←cif/lifecycle); OpenAI(prospect)+Stripe(EEA) clean.
- **Evidence ingest + R2:** 10/10 vendor docs parsed→Qdrant AND persisted to R2 with `storageKey` set.
- **Assessment:** AWS StateGraph→confirm-gate→CrewAI → 18 findings (11 partial w/ citations, 7 insufficient).
- **SoD on findings:** maker (author) 403; checker (ict_risk_officer) 200.
- **Arrangement contract metadata (gap-1):** surfaced in the confirm-gate summary + persisted via the create API.

## F6 ✅ Upload filter rejected valid .md/.txt on `application/octet-stream` (FIXED this session)
`middleware/fileUpload.ts` fileFilter requires BOTH a known extension AND a recognized mimetype
(`ALLOWED_EXTENSIONS.has(ext) && ALLOWED_MIME_TYPES.has(mimetype)`). Browsers / many HTTP clients send
`application/octet-stream` (or empty) for `.md`/`.txt`, so a legitimate markdown contract is rejected with
a misleading *"Unsupported file type: .md"* (the message shows only the ext, hiding that the MIME is the
real cause). Surfaced live when the test client's python mimetypes DB didn't know `.md`.
**FIXED:** text extensions now accept octet-stream/empty MIME (extension-gated); binary types still require a matching MIME; the error now includes the actual MIME. Verified: `.md` as `application/octet-stream` → 201.

## F7 ✅ Exit-artefact approval had NO SoD/RBAC gate (FOUND + FIXED this session — exit-strategy E2E)
`modules/exit-strategy/exit-strategy.controller.ts` `decide()` (POST /exit-strategy/:id/approve|reject)
checked only org-scope + "is it still a draft" — it had **no capability gate and no maker≠checker check**.
So the *analyst who drafted* an exit blueprint could approve their own artefact (observed live: analyst
approve → HTTP 200 "Exit artefact approved"). Same bug class as the reconciliation F3 hole: a management-
body sign-off reachable by a maker.
**FIXED:** `decide()` now runs `decisionDenial()` → (1) requires the CHECKER capability `risk:accept`
(ict_risk_officer / group_risk), (2) blocks the drafter from deciding their own artefact (createdBy ===
userId). Mirrors approvalService.assertCanDecide (finding-gate SoD). +2 unit regressions in
exitStrategyController.unit.test.ts (maker→403, self-approve→403); 14/14 green.
**Verified live (rebuilt image 3933ef9e8fa9, arrangement 7eb935d3 / Cloudflare, critical):**
- analyst drafts blueprint → 200
- analyst (maker) self-approve → **403** "requires the risk-acceptance role"
- business_owner (no risk:accept) → **403**
- ict_risk_officer (checker, ≠ drafter) → **200 approved**

## Exit lifecycle E2E (clean, by-design roles — NOT a bug)
`start_exit` is a non-approval (operational) transition needing `arrangement:edit`; `complete_exit` is the
terminal checker-gated (`risk:accept`) decision. So `ict_risk_officer` (holds arrangement:[read,check], not
edit) is correctly denied `start_exit` — that earlier "denied" observation was the wrong role, not a defect.
Verified full path on 7eb935d3:
- analyst `start_exit` (under_review → **exiting**) → 200
- analyst `complete_exit` → **403** "management-body decision — a checker role is required"
- ict_risk_officer `complete_exit` (exiting → **exited**) → 200

## Exit enrichment (provider-matches / reintegration) = 404 BY DESIGN (not a bug)
Scope-down AUD-P1-02: alternative-provider matching + reintegration estimation are scope-adjacent to the
DORA Art 28(8) core (= having a documented exit blueprint) and are disabled unless EXIT_ENRICHMENTS_ENABLED=true.
The exit blueprint itself is always available. 404 on those two endpoints is the intended scope boundary.

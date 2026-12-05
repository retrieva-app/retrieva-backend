#!/usr/bin/env python3
"""Grounded Claims for the retrieva-backend OpenWiki (OKF v0.2).

Each material claim on a wiki page is tracked to VERSIONED source evidence — the file's current git
blob SHA. When a source file changes, its blob SHA changes, so `check` flags the claims that need
re-review (the "detect changes that may make documentation outdated" feature).

  python3 .claims/claims.py generate   # (re)write the per-page sidecars with current blob SHAs
  python3 .claims/claims.py check       # compare recorded vs current blobs → list STALE claims

Sidecars land at .claims/<page-without-.md>.json. Run from the repo (any cwd inside it)."""
from __future__ import annotations
import json, os, subprocess, sys, datetime

# (id, page, statement, [(path, note), ...])  — statements are the MATERIAL facts an agent must trust.
CLAIMS = [
    ("overview.stategraph", "architecture/overview.md",
     "The compliance assessment is a LangGraph StateGraph with a human-confirm interrupt; routing edges are data-conditional (never LLM-decided) and the LLM lives only in the gap node.",
     [("services/orchestrator/assessmentGraph.ts", "the StateGraph nodes + edges")]),
    ("overview.mount-table", "architecture/overview.md",
     "Every HTTP router is registered in one authoritative mount table.",
     [("openapi/mounts.ts", "API_MOUNTS"), ("app.ts", "app.use mounts")]),
    ("overview.sovereign-data", "architecture/overview.md",
     "The data of record is operator-provisioned, not baked: Postgres reads DATABASE_URL at call time (throws if unset), and the S3-compatible object store is selected from env (R2 then DO Spaces) and no-ops when neither is set — so EU residency / self-hosting is a deployment choice, not gated in code.",
     [("config/db.ts", "lazy pool reads DATABASE_URL at call time"), ("config/storage.ts", "env-selected backend, graceful no-op")]),

    ("domain-model.arrangement-fact", "architecture/domain-model.md",
     "The ICT contractual arrangement is the regulated fact; legal entity, business function, provider node and ICT service are its dimensions (a star schema).",
     [("db/schema/arrangements.ts", "the fact table + dimension FKs")]),
    ("domain-model.contract-on-arrangement", "architecture/domain-model.md",
     "Contract metadata (reference/start/end/notice/governing-law, RT.02.01 B_02.02) lives on the arrangement, not the vendor, so one provider can back two functions under two contracts.",
     [("db/schema/arrangements.ts", "contract_* columns, migration 0038")]),
    ("domain-model.register-projection", "architecture/domain-model.md",
     "The Register of Information is generated on demand as a projection of the arrangement graph — there is no separately-maintained register form.",
     [("services/registerProjection.ts", "assembleRegister()")]),
    ("domain-model.evidence-two-tier", "architecture/domain-model.md",
     "Evidence is two-tier: provider-global (shared across a provider's arrangements) or arrangement-local; deduped by content hash.",
     [("db/schema/evidence.ts", "scope + hash")]),

    ("authz.role-assignments-sot", "architecture/authorization-model.md",
     "role_assignments is the single source of truth for authorization: (user_id, scope_type, scope_id, role), unique per tuple.",
     [("db/schema/roleAssignments.ts", "the table")]),
    ("authz.can-capabilities", "architecture/authorization-model.md",
     "can(user, capability, {organizationId}) resolves the user's role_assignments and maps roles to capabilities; controllers gate on capabilities, never a raw isAdmin.",
     [("services/security/can.ts", "can()"), ("config/authz/capabilities.ts", "roleGrants")]),
    ("authz.sod-maker-checker", "architecture/authorization-model.md",
     "A finding decision enforces three SoD gates in order: role (finding:approve), maker != checker, and an override reason when contradicting the AI verdict.",
     [("services/assessment/applyFindingDecision.ts", "the no-bypass decision service")]),
    ("authz.entity-scope", "architecture/authorization-model.md",
     "Multi-tenant isolation is enforced at the data layer: every repository query ANDs in an entity-scope condition.",
     [("services/security/entityScope.ts", "entityScopeCondition")]),

    ("data.migrations", "architecture/data-layer.md",
     "Schema changes are generated as reviewable SQL migrations and applied at boot before Express starts.",
     [("db/migrate.ts", "runMigrations"), ("drizzle.config.js", "generate config")]),

    ("assessment.stategraph-nodes", "workflows/assessment-pipeline.md",
     "The assessment StateGraph has nodes intake -> gap -> findings plus a terminal halt, with a human-confirm interrupt between intake and gap (halt-on-doubt below min confidence).",
     [("services/orchestrator/assessmentGraph.ts", "addNode intake/gap/findings/halt")]),
    ("assessment.crew-a2a", "workflows/assessment-pipeline.md",
     "The gap node calls the CrewAI service over A2A when CREW_A2A_ENABLED, else the in-process engine runs; both return the same {findings,verdicts,citations} schema.",
     [("services/orchestrator/crewClient.ts", "A2A client"), ("services/assessment/assessmentEngine.ts", "in-process engine")]),
    ("assessment.findings-citations", "workflows/assessment-pipeline.md",
     "Each finding carries deterministic citations [{source,snippet}] from Qdrant (not LLM-invented); the AI draft is preserved beside the human decision.",
     [("db/schema/findings.ts", "citations + status")]),

    ("lifecycle.states", "workflows/arrangement-lifecycle.md",
     "The arrangement lifecycle enum is prospect -> due_diligence -> active -> under_review -> remediation, with active|under_review -> exiting -> exited.",
     [("db/schema/enums.ts", "arrangement_lifecycle")]),
    ("lifecycle.onboarding-gate", "workflows/arrangement-lifecycle.md",
     "approve_onboarding (prospect -> active) is blocked until a pre-contract due-diligence assessment has run (DORA Art. 28(4)).",
     [("services/onboarding/onboardingDecision.ts", "activationBlockers")]),

    ("evidence.indra-ocr", "workflows/evidence-ingestion-rag.md",
     "When INDRA_URL is set, Indra OCR replaces the in-cluster markitdown/Docling conversion path for images and PDFs; falls back to local pdf-parse if the service is down.",
     [("config/documentConversion.ts", "isIndraEnabled/convertViaIndra")]),
    ("evidence.r2-retention", "workflows/evidence-ingestion-rag.md",
     "Evidence ingest retains the raw source document in object storage (R2) and sets storage_key — best-effort, so a storage outage does not fail the ingest.",
     [("config/storage.ts", "buildEvidenceKey/uploadFile"), ("modules/arrangements/arrangements.controller.ts", "ingestArrangementEvidence")]),
    ("evidence.per-arrangement-qdrant", "workflows/evidence-ingestion-rag.md",
     "Each arrangement's evidence is indexed into a per-arrangement Qdrant collection with deterministic point IDs (contentHash(arrangementId:fileName:chunkIndex)).",
     [("services/assessment/arrangementRag.ts", "indexArrangementText")]),

    ("reconciliation.rules", "workflows/cross-source-reconciliation.md",
     "The reconciliation engine has six deterministic rules (cif_flag / contract_end_source / data_residency_vs_country / notice_window / lifecycle_vs_contract / provider_lei), each routed to an owning role.",
     [("services/reconciliation/reconciliationRules.ts", "reconcileArrangement")]),
    ("reconciliation.sod", "workflows/cross-source-reconciliation.md",
     "A reconciliation case may be decided only by a user who holds its routed role or an admin/risk override.",
     [("modules/reconciliation/reconciliation.controller.ts", "sodDenial/mayDecideCase")]),

    ("register.templates", "workflows/register-of-information.md",
     "The RT.02.01 field map defines the EBA ITS templates B_01/B_02/B_03/B_05/subcontracting; a required field resolving null surfaces as a gap, never a silent blank.",
     [("config/register/rt0201FieldMap.ts", "template field map"), ("services/registerProjection.ts", "collectGaps")]),

    ("queues.routing", "workflows/exception-queues.md",
     "Approving a non_compliant finding opens a remediation risk routed to the owning party by control domain, with graduated escalation to group_risk for HIGH/CRITICAL on a CIF arrangement.",
     [("services/assessment/findingRouting.ts", "routing + escalation")]),

    ("prompts.git-fallback", "integrations/llm-gateway-and-prompts.md",
     "Prompt resolution tries the managed Langfuse prompt and falls back to the Git-committed template on ANY error — resolveManagedPrompt never throws past the Git fallback.",
     [("config/promptManager.ts", "resolveManagedPrompt/fetchLangfusePrompt")]),
    ("gateway.swappable-boundary", "integrations/llm-gateway-and-prompts.md",
     "Inference is a swappable boundary: chat carries no provider SDK and targets a single gateway endpoint from env (LITELLM_BASE_URL), and embeddings default to self-hosted Ollama (EMBEDDING_PROVIDER=ollama, OLLAMA_BASE_URL) — so chat + embeddings can be pinned EU-sovereign or fully local (air-gapped) without a code change.",
     [("config/llmProvider.ts", "GATEWAY_BASE_URL from env, no provider SDK"), ("config/embeddings.ts", "EMBEDDING_PROVIDER defaults to ollama")]),

    ("storage.r2-preferred", "integrations/object-storage.md",
     "config/storage selects the object-storage backend as R2 first, then DigitalOcean Spaces, else no-ops.",
     [("config/storage.ts", "backend selection")]),

    ("async.worker-tier", "integrations/async-jobs.md",
     "The web process only enqueues BullMQ jobs; a separate worker process drains them — without it, queued jobs (completeness audit, reminders) never run.",
     [("workers/index.ts", "the worker entrypoint")]),

    ("api.mount-table", "operations/api-surface.md",
     "Adding a router requires registering it in openapi/mounts.ts; an integration test (drift guard) fails if a mounted router is missing from the table.",
     [("openapi/mounts.ts", "API_MOUNTS"), ("tests/integrationtest/openapi.integration.test.ts", "drift guard")]),

    ("testing.pg17-floor", "operations/testing.md",
     "Integration tests run a real Postgres via a testcontainer pinned to postgres:17-alpine, and the plumbing test asserts an engine floor of >= 17.",
     [("tests/integrationtest/pgSetup.js", "testcontainer image"), ("tests/integrationtest/db.integration.test.js", ">=17 assertion")]),

    ("copilot.org-wide-scope", "workflows/copilot-qa.md",
     "The conversational copilot is org-wide by default: a conversation with no pinned workspace retrieves across the caller's entity-narrowed workspace set (a should-OR filter); a pinned conversation uses the single-workspace filter.",
     [("services/rag.ts", "_resolveRetrievalScope"), ("services/rag/queryRetrieval.ts", "buildQdrantFilter should-OR")]),
    ("copilot.live-register-source", "workflows/copilot-qa.md",
     "A compact, entity-scoped live snapshot of the Register of Information is injected as a synthetic numbered source (Source 1), so the copilot answers about the org's own state (counts/overdue/concentration) with cited, judge-verifiable facts.",
     [("services/rag/workflowContext.ts", "buildWorkflowContext"), ("services/rag.ts", "_buildWorkflowSourceDoc")]),
    ("copilot.judge-and-persist", "workflows/copilot-qa.md",
     "The LLM judge verifies grounding against the sources' CONTENT (not just titles), and the assistant turn is persisted WITH its sources so citations survive a refetch/reload.",
     [("services/rag/llmJudge.ts", "formatSourcesForJudge uses context"), ("repositories/drizzle/MessageRepository.ts", "addMessagePair persists sources")]),
    ("copilot.memory-rolling-summary", "workflows/copilot-qa.md",
     "Memory is conversational continuity only: recent turns stay verbatim (token-budgeted) and older turns fold into an encrypted per-conversation running summary (non-citable, best-effort) — grounding stays retrieval, not remembered facts.",
     [("services/rag/conversationMemory.ts", "budgetRecentWindow + updateConversationSummary")]),
    ("copilot.response-cache", "workflows/copilot-qa.md",
     "Repeated questions hit a Redis cache keyed by question+tenant (workspace, or org:<org>:<entityScopeHash> for the org-wide copilot); live-register-cited answers are skipped and a cache hit still persists the turn.",
     [("services/rag.ts", "_maybeCacheResult + _resolveCacheContext")]),
    ("copilot.input-injection-guard", "workflows/copilot-qa.md",
     "Before cache/retrieval/LLM, _guardInput runs a deterministic prompt-injection pre-filter (analyzeForInjection) that BLOCKS conservatively outside prod (critical pattern = score 100) so legitimate questions are not refused; strict mode (isStrictGuardrailMode, ON by default in production) lowers the line to 50.",
     [("services/rag.ts", "_screenInput + isStrictGuardrailMode block line"), ("utils/security/promptInjectionDetector.ts", "analyzeForInjection scored patterns")]),
    ("copilot.moderation-precheck", "workflows/copilot-qa.md",
     "A cheap single-label LLM moderation classifier runs after the injection regex for the harmful-content class (sexual/hate/harassment/self-harm/violence/illegal); fail-open (missing model/timeout/error -> not flagged) and benign off-topic passes (handled by the scope prompt).",
     [("services/rag/inputModeration.ts", "moderateQuestion fail-open single-label"), ("services/rag.ts", "_moderateInput + _getModerationModel")]),
]


def repo_root() -> str:
    return subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                          cwd=os.path.dirname(os.path.abspath(__file__))).stdout.strip()


def blob_sha(root: str, path: str) -> str | None:
    r = subprocess.run(["git", "rev-parse", f"HEAD:{path}"], capture_output=True, text=True, cwd=root)
    return r.stdout.strip()[:12] if r.returncode == 0 else None


def head(root: str) -> str:
    return subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=root).stdout.strip()


def group_by_page():
    pages: dict[str, list] = {}
    for cid, page, statement, ev in CLAIMS:
        pages.setdefault(page, []).append((cid, statement, ev))
    return pages


def generate():
    root = repo_root()
    claims_dir = os.path.join(root, "openwiki", ".claims")
    commit = head(root)
    today = datetime.date.today().isoformat()
    total_ev = missing = 0
    for page, claims in group_by_page().items():
        out = {"page": page, "okf_version": "0.2", "recordedCommit": commit, "recordedAt": today, "claims": []}
        for cid, statement, ev in claims:
            evidence = []
            for path, note in ev:
                sha = blob_sha(root, path)
                total_ev += 1
                if sha is None:
                    missing += 1
                    print(f"  !! missing source for claim {cid}: {path}")
                evidence.append({"path": path, "blob": sha, "note": note})
            out["claims"].append({"id": cid, "statement": statement, "evidence": evidence})
        dest = os.path.join(claims_dir, page[:-3] + ".json")  # drop .md
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "w") as f:
            json.dump(out, f, indent=2, ensure_ascii=False)
            f.write("\n")
    print(f"generated {sum(len(c) for c in group_by_page().values())} claims across {len(group_by_page())} pages "
          f"@ {commit} ({total_ev} evidence refs, {missing} missing)")


def check():
    root = repo_root()
    claims_dir = os.path.join(root, "openwiki", ".claims")
    stale = fresh = 0
    for dirpath, _, files in os.walk(claims_dir):
        for fn in files:
            if not fn.endswith(".json"):
                continue
            data = json.load(open(os.path.join(dirpath, fn)))
            for c in data.get("claims", []):
                for e in c["evidence"]:
                    current = blob_sha(root, e["path"])
                    if current != e["blob"]:
                        stale += 1
                        print(f"  STALE  {c['id']}  ({e['path']}: recorded {e['blob']} -> now {current}) — RE-REVIEW")
                    else:
                        fresh += 1
    print(f"check: {fresh} evidence refs current, {stale} STALE" + (" ✓ all claims grounded" if stale == 0 else ""))
    sys.exit(1 if stale else 0)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "check"
    (generate if cmd == "generate" else check)()

# OpenWiki — change log

Reserved OKF scaffolding (not a concept). Newest first.

## 2026-12-04 — retire the openwiki CLI auto-refresh (hand-maintained + claims.py)

- Removed `.github/workflows/openwiki-update.yml` (scheduled `openwiki code --update`). The upstream
  `openwiki` CLI (0.9.0) aborts on this wiki: its native claims brain validates `.claims/` against its
  own schema (`schemaVersion`/`pageVersion: sha256`/`evidence:[{resource,version}]`) and rejects our
  git-blob format (`{page, recordedCommit, evidence:[{path,blob,note}]}`). The two grounding mechanisms
  are different (git-blob drift vs the CLI's resolver versions) and can't share a sidecar; there's no
  CLI toggle to skip its claims brain.
- Resolution: the wiki is **hand-maintained**; grounding + drift detection stay with `claims.py`
  (`generate`/`check`) + the `openwiki-claims.yml` CI signal (both kept). Update pages by editing +
  `claims.py generate`.

## 2026-12-04 — DORA Copilot page (org-wide + live-register grounding)

- Added [[workflows/copilot-qa]] — the conversational copilot (`askWithConversation`): org-wide by
  default (entity-isolated should-OR scope), three grounding sources (vendor docs + DORA KB + a live
  Register-of-Information snapshot injected as a cited synthetic source), judge-verifies-against-content,
  and source persistence. Wired into `workflows/index.md` + the root index.
- Grounded against: `services/rag.ts`, `services/rag/workflowContext.ts`, `services/rag/queryRetrieval.ts`,
  `services/rag/llmJudge.ts`, `prompts/ragPrompt.ts`.
- Hand-authored (OKF): the `openwiki@latest` CLI regen currently aborts on a claims-sidecar schema
  mismatch (bespoke `.claims` format vs the CLI's native schema) — tracked as a separate fix.
- Author: claude-opus-4-8.

## 2026-11-29 — initial generation

- Generated the Retrieva agent wiki (OKF v0.2): root `index.md`, `INSTRUCTIONS.md`, and concept pages
  under `architecture/`, `workflows/`, `integrations/`, `operations/`.
- Grounded against the backend at HEAD (611 TS/JS files, 41 schema tables, 41 migrations), the Next.js
  BFF frontend, and the CrewAI A2A crew.
- Author: claude-opus-4-8/openwiki. Covers the system map, domain model, authorization, data layer, the
  six core workflows, the three integrations, and operations (run/test/API).

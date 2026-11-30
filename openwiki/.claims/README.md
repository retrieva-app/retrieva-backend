# Grounded Claims (OKF v0.2)

The sidecars here are what make this an **OpenWiki**, not just Markdown: each **material claim** on a wiki
page is tracked to **versioned source evidence** — the cited file's current **git blob SHA**. When a
source file changes, its blob SHA changes, so a claim can be flagged for **re-review** ("detect changes
that may make documentation outdated").

## Layout

- `claims.py` — the tool. Holds the claim definitions and grounds/checks them against git.
- `<page>.json` — one sidecar per wiki page (mirrors the page tree), e.g.
  `architecture/domain-model.json` grounds the claims on `architecture/domain-model.md`.

Each claim: `{ id, statement, evidence: [{ path, blob, note }] }`, where `blob` is the 12-char git blob
SHA of `path` at the recorded commit.

## Commands

```bash
python3 openwiki/.claims/claims.py generate   # (re)ground all claims against the current HEAD blobs
python3 openwiki/.claims/claims.py check        # flag claims whose source blob has drifted (exit 1 if any)
```

## Workflow

1. Change code → a cited file's blob moves.
2. `check` reports `STALE <claim.id> (<path>: <recorded> -> <current>) — RE-REVIEW`.
3. Update the affected wiki page if the claim no longer holds, then `generate` to re-ground.
4. CI (`.github/workflows/openwiki-claims.yml`) runs `check` on PRs that touch code/wiki as a
   non-blocking drift signal.

> These are grounded facts, not a guarantee of correctness — a drift flag means "re-read the source and
> confirm the claim still holds", per the OpenWiki "review material claims" caution.

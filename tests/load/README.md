# Load & performance testing (k6)

[k6](https://k6.io) performance tests for the Retrieva backend. All scenarios share one workload
(`lib/workload.js`) that hits **only** `/health` and `/api-docs.json` — unauthenticated, **not** behind
the `/api` rate limiter, and **no LLM calls** — so they're safe to run against any environment without
tripping limits or spending LLM budget. (They exercise the HTTP/Express/Node serving layer + the box's
request capacity; for data-layer/LLM bottlenecks add authed scenarios later, budget-aware.)

## Scenarios (the test types)

| Script | Type | Question it answers | Shape |
|---|---|---|---|
| `smoke.js` | Smoke | Up, fast, correct? (gate before bigger runs) | 1 VU × 10 iters |
| `load.js` | **Load** | Does it meet SLOs under **normal→peak** traffic? | ramp → hold `VUS` → down |
| `stress.js` | **Stress / breakpoint** | **Where** does it break? which resource saturates first? | step past peak to `MAX` |
| `spike.js` | **Spike** | Absorb + **recover** from a sudden burst? | baseline → spike `SPIKE` → recover |
| `soak.js` | **Soak / endurance** | Leaks / drift over hours? | steady `VUS` for `SOAK` |

## Metrics to watch

**Client-side (k6 prints these in the end-of-run summary):**
| Metric | k6 name | SLO (enforced in load/soak) |
|---|---|---|
| **Latency p95 / p99** (not avg — outliers hide in the mean) | `http_req_duration` (+ per-endpoint `health_ms`, `api_docs_ms`) | health p95<300ms · api-docs p95<800ms |
| **Throughput / RPS** | `http_reqs` (count & rate) | reported |
| **Error rate** | `http_req_failed` | <1% |
| **Checks passing** | `checks` | >99% |

**Server-side saturation (k6 can't see this — watch it in Grafana *during* the run):** CPU, memory,
disk, and Postgres connections on the box. The box already ships hostmetrics + a Postgres receiver to
**Grafana Cloud** (stack `kanmegnea`, `deployment_environment=prod` — see shared-infra ADR/observability).
Open those dashboards while a scenario runs; for stress, note **which resource saturates first** (CPU vs
mem vs DB connections). Quick ad-hoc view on the box: `ssh deploy@<box> 'docker stats --no-stream'`.

## Run locally (primary — against the dev stack, rate-limits off)
```bash
brew install k6                               # once
make -C ../../shared-infra retrieva-up        # local stack up
cd retrieva-backend
npm run load:smoke                            # smoke gate
npm run load                                  # normal→peak
npm run load:stress                           # find the knee
npm run load:spike                            # burst + recovery
npm run load:soak                             # endurance (default 30m)
# tune any run:
k6 run -e BASE_URL=http://localhost:3007 -e VUS=50 -e HOLD=3m tests/load/load.js
```

## Run on demand in CI
**Actions → "Load test" → Run workflow** → provide `base_url`, pick a `scenario`, set `vus`/`duration`.
It never runs automatically (slow + would hit a live target).

## Targeting prod (`https://retrieva-api.kanmegne.com`)
Safe for these two endpoints (both bypass the `/api` limiter, no LLM), but the box is **shared** — keep
VUs modest and watch Grafana. **Never** point load tests at authenticated / chat / assessment endpoints:
they're rate-limited and spend LLM budget. For real capacity work, load-test the **local** stack first.

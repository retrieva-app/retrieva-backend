// Shared workload + thresholds for every k6 scenario (smoke/load/stress/spike/soak).
// Targets ONLY unauthenticated, non-rate-limited, non-LLM endpoints so it's safe in any env:
//   /health        — mounted OUTSIDE /api → not behind the rate limiter; no LLM
//   /api-docs.json — static OpenAPI spec → a real JSON render, still no auth/LLM
// (For data-layer/LLM bottlenecks you'd add authed scenarios later — budget-aware, see README.)
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3007').replace(/\/+$/, '');

// Per-endpoint latency trends (so the summary separates /health from the heavier /api-docs.json).
const healthMs = new Trend('health_ms', true);
const docsMs = new Trend('api_docs_ms', true);

// CLIENT-SIDE metrics k6 reports automatically:
//   http_req_duration (p95/p99 latency) · http_reqs (throughput/RPS) · http_req_failed (error rate).
// SERVER-SIDE saturation (CPU/mem/disk/Postgres) is NOT visible to k6 → watch Grafana during a run
// (see README). These thresholds are the client-side SLOs; scenarios may relax them (stress/spike).
export const sloThresholds = {
  http_req_failed: ['rate<0.01'], // <1% errors
  'http_req_duration{ep:health}': ['p(95)<300', 'p(99)<800'],
  'http_req_duration{ep:api-docs}': ['p(95)<800', 'p(99)<1500'],
  checks: ['rate>0.99'], // >99% checks pass
};

export function workload() {
  const health = http.get(`${BASE_URL}/health`, { tags: { ep: 'health' } });
  check(health, { 'health 200': (r) => r.status === 200 });
  healthMs.add(health.timings.duration);

  const docs = http.get(`${BASE_URL}/api-docs.json`, { tags: { ep: 'api-docs' } });
  check(docs, { 'api-docs 200': (r) => r.status === 200 });
  docsMs.add(docs.timings.duration);

  sleep(1);
}

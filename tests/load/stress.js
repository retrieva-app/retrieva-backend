// STRESS / BREAKPOINT — push PAST normal peak in steps to find where latency/errors degrade (the knee).
// Thresholds are OBSERVATIONAL (abortOnFail:false) — degradation is EXPECTED; the goal is to locate the
// breaking point and watch which server resource saturates first (CPU vs mem vs Postgres) in Grafana.
//   k6 run tests/load/stress.js    ·    -e MAX=200 -e STEP=4m
import { workload } from './lib/workload.js';

const MAX = Number(__ENV.MAX || 120);
const STEP = __ENV.STEP || '2m';

export const options = {
  stages: [
    { duration: '1m', target: Math.round(MAX * 0.25) },
    { duration: STEP, target: Math.round(MAX * 0.5) },
    { duration: STEP, target: Math.round(MAX * 0.75) },
    { duration: STEP, target: MAX }, // beyond expected peak
    { duration: '2m', target: 0 }, // recover
  ],
  thresholds: {
    // Non-aborting: record where the SLO is first breached instead of failing the run outright.
    http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: false }],
    http_req_duration: [{ threshold: 'p(95)<2000', abortOnFail: false }],
  },
};

export default workload;

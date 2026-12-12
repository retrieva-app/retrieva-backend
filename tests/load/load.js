// LOAD — expected NORMAL → PEAK traffic. The baseline "does it meet SLOs under realistic load?" test.
// Enforces the client-side SLOs (p95/p99 latency, <1% errors). Watch server CPU/mem/DB in Grafana too.
//   k6 run tests/load/load.js    ·    -e VUS=50 -e HOLD=3m -e BASE_URL=https://retrieva-api.kanmegne.com
import { workload, sloThresholds } from './lib/workload.js';

const PEAK = Number(__ENV.VUS || 20);

export const options = {
  stages: [
    { duration: __ENV.RAMP || '30s', target: PEAK }, // ramp to peak
    { duration: __ENV.HOLD || '2m', target: PEAK }, // hold at peak
    { duration: '15s', target: 0 }, // ramp down
  ],
  thresholds: sloThresholds,
};

export default workload;

// SOAK / ENDURANCE — a steady MODERATE load held for a long time to surface slow problems a short run
// hides: memory leaks, connection-pool exhaustion, gradual latency drift, disk fill. Watch the Grafana
// mem/handles/Postgres-connections trend over the whole run — it should stay FLAT, not climb.
//   k6 run tests/load/soak.js    ·    -e VUS=10 -e SOAK=2h -e BASE_URL=https://retrieva-api.kanmegne.com
import { workload, sloThresholds } from './lib/workload.js';

export const options = {
  stages: [
    { duration: '1m', target: Number(__ENV.VUS || 10) },
    { duration: __ENV.SOAK || '30m', target: Number(__ENV.VUS || 10) }, // steady, long
    { duration: '1m', target: 0 },
  ],
  thresholds: sloThresholds,
};

export default workload;

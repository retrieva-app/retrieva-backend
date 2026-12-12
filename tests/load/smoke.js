// SMOKE — minimal load, a quick "is it up + fast + correct" gate. Run before any bigger scenario.
//   k6 run tests/load/smoke.js    ·    -e BASE_URL=https://retrieva-api.kanmegne.com
import { workload, sloThresholds } from './lib/workload.js';

export const options = {
  vus: 1,
  iterations: 10,
  thresholds: sloThresholds,
};

export default workload;

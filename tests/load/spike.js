// SPIKE — a sudden sharp burst on top of a low baseline, then back down. Tests how the system absorbs
// and RECOVERS from a traffic surge (autoscaling has none here → this shows degradation + recovery time).
//   k6 run tests/load/spike.js    ·    -e SPIKE=150
import { workload } from './lib/workload.js';

const SPIKE = Number(__ENV.SPIKE || 100);

export const options = {
  stages: [
    { duration: '30s', target: 5 }, // baseline
    { duration: '10s', target: SPIKE }, // sudden spike
    { duration: '1m', target: SPIKE }, // sustain the burst
    { duration: '10s', target: 5 }, // drop back
    { duration: '1m', target: 5 }, // observe recovery
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: false }],
    http_req_duration: [{ threshold: 'p(95)<2500', abortOnFail: false }],
  },
};

export default workload;

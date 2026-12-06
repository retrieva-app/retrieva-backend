// Dead-letter queue replay (resilience). Re-enqueues jobs that landed in the DLQ (retries exhausted)
// back onto their source queue, after the operator has addressed the root cause.
//
//   npx tsx scripts/replay-dlq.ts            # list what's in the DLQ (dry run)
//   npx tsx scripts/replay-dlq.ts --replay   # re-enqueue every DLQ job to its source queue, then remove it
//
// A DLQ entry carries { sourceQueue, jobName, data, failedReason, attemptsMade, failedAt }
// (see workers/resilience.ts `deadLetter`).
import { deadLetterQueue } from '../workers/resilience.js';
import {
  assessmentQueue,
  questionnaireQueue,
  monitoringQueue,
  discoveryQueue,
  completenessQueue,
  surveillanceQueue,
} from '../config/queue.js';
import type { Queue } from 'bullmq';

const SOURCE: Record<string, Queue> = {
  assessmentJobs: assessmentQueue as unknown as Queue,
  questionnaireJobs: questionnaireQueue as unknown as Queue,
  monitoringJobs: monitoringQueue as unknown as Queue,
  discoveryJobs: discoveryQueue as unknown as Queue,
  completenessJobs: completenessQueue as unknown as Queue,
  surveillanceJobs: surveillanceQueue as unknown as Queue,
};

async function main() {
  const replay = process.argv.includes('--replay');
  const jobs = await deadLetterQueue.getJobs(['waiting', 'completed', 'failed', 'delayed', 'paused']);
  if (!jobs.length) {
    console.log('DLQ is empty.');
    return;
  }
  console.log(`DLQ has ${jobs.length} job(s)${replay ? ' — replaying' : ' (dry run; pass --replay to re-enqueue)'}:`);
  for (const job of jobs) {
    const d = job.data as { sourceQueue: string; jobName: string; data: unknown; failedReason?: string };
    console.log(`  - ${d.sourceQueue}/${d.jobName}  (${d.failedReason ?? 'n/a'})`);
    if (!replay) continue;
    const target = SOURCE[d.sourceQueue];
    if (!target) {
      console.warn(`    SKIP — unknown source queue '${d.sourceQueue}'`);
      continue;
    }
    await target.add(d.jobName, d.data);
    await job.remove();
    console.log('    re-enqueued + removed from DLQ');
  }
  await deadLetterQueue.close();
  process.exit(0);
}

main().catch((e) => {
  console.error('replay-dlq failed:', e);
  process.exit(1);
});

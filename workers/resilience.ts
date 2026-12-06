// Shared BullMQ resilience: jittered backoff (no thundering herd) + a dead-letter queue (durable record
// + replay for permanently-failed jobs). Workers spread `workerSettings` into their options and call
// `deadLetter(...)` from `.on('failed')`; queues opt into jitter with `backoff: { type: 'custom', delay }`.
import { Queue, type ConnectionOptions, type Job, type MinimalJob } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import logger from '../config/logger.js';

const connection = redisConnection as unknown as ConnectionOptions;
const MAX_BACKOFF_MS = 15 * 60 * 1000;

/** Base delay for a job's backoff, read from its own `backoff.delay` (set per queue); default 30s. */
function baseDelay(job?: MinimalJob): number {
  const bo = job?.opts?.backoff;
  const d = bo && typeof bo === 'object' ? (bo as { delay?: number }).delay : undefined;
  return Number(d) || 30000;
}

/**
 * Jittered exponential backoff strategy (Retry pattern — "+ jitter"). delay = base · 2^(n-1), capped,
 * then FULL jitter (uniform in [0, delay]) so a cohort of jobs that failed together does NOT retry in
 * lockstep and re-stampede the recovering downstream. Registered on every Worker via settings.
 */
export function jitteredBackoff(attemptsMade: number, _type?: string, _err?: Error, job?: MinimalJob): number {
  const exp = baseDelay(job) * 2 ** Math.max(0, attemptsMade - 1);
  return Math.round(Math.random() * Math.min(exp, MAX_BACKOFF_MS));
}

/** Spread into each `new Worker(..., { ...workerSettings })` so `backoff: { type: 'custom' }` jitters. */
export const workerSettings = { settings: { backoffStrategy: jitteredBackoff } };

// Dead-letter queue — a parking lot for jobs that exhausted their retries. No worker drains it (replay
// is explicit via scripts/replay-dlq.ts); entries are retained for inspection.
export const deadLetterQueue = new Queue('deadLetterJobs', {
  connection,
  defaultJobOptions: { removeOnComplete: false, removeOnFail: false },
});

/**
 * On a job's FINAL failure (attempts exhausted), copy it to the DLQ + alert. Best-effort, never throws
 * into the worker's failed handler. No-op while BullMQ still has retries left.
 */
export async function deadLetter(sourceQueue: string, job: Job | undefined, err: unknown): Promise<void> {
  try {
    if (!job) return;
    const attempts = job.opts?.attempts ?? 1;
    if (job.attemptsMade < attempts) return; // not final — BullMQ will retry
    await deadLetterQueue.add(`dead:${sourceQueue}`, {
      sourceQueue,
      jobName: job.name,
      jobId: job.id,
      data: job.data,
      failedReason: err instanceof Error ? err.message : String(err),
      attemptsMade: job.attemptsMade,
      failedAt: new Date().toISOString(),
    });
    logger.error('Job dead-lettered (retries exhausted) — needs attention', {
      service: 'dlq',
      sourceQueue,
      jobName: job.name,
      jobId: job.id,
      attemptsMade: job.attemptsMade,
    });
  } catch (e) {
    logger.error('Failed to dead-letter a job', {
      service: 'dlq',
      sourceQueue,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

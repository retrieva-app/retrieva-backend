/**
 * Tiny in-process per-key concurrency guard (DoS F3).
 *
 * Bounds simultaneous EXPENSIVE inline operations per user — specifically the assessment *resume* path,
 * which runs the LLM `gap` node inline on the request (not via the BullMQ worker, whose concurrency is
 * already bounded). Without this, a user could fan out many concurrent inline LLM graphs, amplifying
 * cost and holding connections. In-memory / per-instance by design (the inline path is process-local;
 * the queued path has its own worker-concurrency bound) — not a cross-instance quota.
 */
const inFlight = new Map<string, number>();

/** Reserve a slot for `key` if under `max`; returns false (caller should 429) when at capacity. */
export function tryAcquire(key: string, max: number): boolean {
  const current = inFlight.get(key) ?? 0;
  if (current >= max) return false;
  inFlight.set(key, current + 1);
  return true;
}

/** Release a previously-acquired slot (call in a `finally`). */
export function release(key: string): void {
  const next = (inFlight.get(key) ?? 1) - 1;
  if (next <= 0) inFlight.delete(key);
  else inFlight.set(key, next);
}

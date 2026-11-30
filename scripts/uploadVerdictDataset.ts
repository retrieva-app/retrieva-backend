#!/usr/bin/env node
/**
 * Upload the labelled verdict gold set (tests/fixtures/verdictEval.json) to a Langfuse Dataset
 * (RTV — connect the TRUST benchmark gold set to Langfuse Datasets).
 *
 * This is the backend twin of the crew's eval/run_eval.py --langfuse uploader: it turns the 23-case
 * human-labelled gold set into a first-class Langfuse Dataset (`retrieva-verdict-gold`) so the verdict
 * benchmark has a managed, versioned gold set in the same place the crew's does. One dataset item per
 * case:
 *   input           = { controlId, evidence }  (exactly what assessControl() needs to judge a case)
 *   expected_output = the expectedVerdict string (the human assessor's label)
 *   metadata        = { id, libraryVersion }
 *
 * Idempotent: the dataset is upserted (re-creating it is a no-op), and items upsert on their `id`
 * (Langfuse keys dataset items on id), so re-running overwrites rather than duplicates. We set each
 * item's id to the case id so the mapping is stable across runs.
 *
 * Reads the same LANGFUSE_* env the app uses (see config/tracing.ts); builds the client the same way
 * (dynamic import of the `langfuse` SDK). Run IN the backend container (it carries the LANGFUSE_* env):
 *   # the runtime image excludes tests/ — copy the fixture in and point the script at it:
 *   docker cp scripts/uploadVerdictDataset.ts <ctr>:/app/scripts/uploadVerdictDataset.ts
 *   docker cp tests/fixtures/verdictEval.json <ctr>:/tmp/verdictEval.json
 *   docker exec -e VERDICT_EVAL_PATH=/tmp/verdictEval.json <ctr> \
 *     node --import tsx scripts/uploadVerdictDataset.ts
 *
 * Usage:  node --import tsx scripts/uploadVerdictDataset.ts [--dataset=retrieva-verdict-gold]
 */
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const BASE =
  process.env.LANGFUSE_BASEURL || process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST;
const PUBLIC = process.env.LANGFUSE_PUBLIC_KEY;
const SECRET = process.env.LANGFUSE_SECRET_KEY;

interface VerdictCase {
  id: string;
  controlId: string;
  expectedVerdict: string;
  evidence?: Array<{ source?: string; snippet?: string }>;
}
interface EvalSet {
  libraryVersion: string;
  cases: VerdictCase[];
}

function parseArgs(argv: string[]) {
  const a = { dataset: 'retrieva-verdict-gold' };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--dataset=')) a.dataset = arg.split('=')[1];
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!BASE || !PUBLIC || !SECRET) {
    console.error('✗ LANGFUSE_BASEURL / LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY must be set.');
    process.exit(1);
  }

  // VERDICT_EVAL_PATH lets an in-pod/in-container run point at a copied gold set (tests/ is not in
  // the runtime image). Mirrors scripts/evaluateVerdicts.js.
  const evalPath =
    process.env.VERDICT_EVAL_PATH || join(__dirname, '..', 'tests', 'fixtures', 'verdictEval.json');
  const raw = await readFile(evalPath, 'utf-8');
  const evalSet = JSON.parse(raw) as EvalSet;

  const { Langfuse } = await import('langfuse');
  const lf = new Langfuse({ publicKey: PUBLIC, secretKey: SECRET, baseUrl: BASE });

  // Upsert the dataset (safe to re-create).
  await lf.createDataset({
    name: args.dataset,
    description:
      'RTV verdict TRUST benchmark gold set — human-labelled DORA control verdicts ' +
      `(control-library v${evalSet.libraryVersion}). Consumed by scripts/evaluateVerdicts.js + ` +
      'the latest→production promotion gate (scripts/promoteVerdictJudge.ts).',
    metadata: { libraryVersion: evalSet.libraryVersion, source: 'tests/fixtures/verdictEval.json' },
  });

  // One item per case — items upsert on id, so re-runs overwrite in place (no duplicates).
  let n = 0;
  for (const c of evalSet.cases) {
    await lf.createDatasetItem({
      datasetName: args.dataset,
      id: c.id,
      input: { controlId: c.controlId, evidence: c.evidence || [] },
      expectedOutput: c.expectedVerdict,
      metadata: { id: c.id, libraryVersion: evalSet.libraryVersion },
    });
    n += 1;
  }

  await lf.flushAsync();
  console.log(`✓ Upserted dataset "${args.dataset}" with ${n} items (library v${evalSet.libraryVersion}).`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal:', err?.message || err);
  process.exit(1);
});

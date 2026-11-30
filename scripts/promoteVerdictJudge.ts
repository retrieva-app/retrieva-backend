#!/usr/bin/env node
/**
 * Eval-gated prompt promotion (RTV) — promote the `retrieva-verdict-judge` prompt from `latest` to
 * `production` ONLY if it beats the labelled gold set.
 *
 * Governance: a freshly-seeded/iterated prompt version is labelled `latest` (it reaches the DEV
 * overlay via LANGFUSE_PROMPT_LABEL=latest). This script is the deliberate, measured gate that moves
 * that same version to `production` — but only when the verdict TRUST benchmark passes.
 *
 * What it does:
 *   1. Runs the REAL verdict benchmark (scripts/evaluateVerdicts.js) against the version currently
 *      labelled `latest` (it forces LANGFUSE_PROMPT_LABEL=latest for the child run — evaluateVerdicts
 *      grades whatever label the judge resolves, and the judge reads LANGFUSE_PROMPT_LABEL). Parses
 *      the resulting accuracy over the 23-case gold set.
 *   2. Compares accuracy to --min-accuracy (default 0.9).
 *   3. DEFAULT = dry-run: prints the accuracy + a clear PASS/FAIL and does NOT relabel. If the score
 *      is below threshold it exits non-zero (a real failure); if it passes but --promote was not
 *      given it exits 0 with a DRY-RUN note.
 *   4. With --promote AND a passing score: adds the `production` label to the version that `latest`
 *      currently points to, via the Langfuse API (PATCH /api/public/v2/prompts/{name}/versions/{v}
 *      with { newLabels: ['production'] }). `latest` is Langfuse-managed and preserved automatically;
 *      newLabels is additive, so the version ends up labelled both `latest` and `production`.
 *
 * Run IN the backend container (it carries LANGFUSE_* + reaches LiteLLM). The runtime image excludes
 * tests/, so copy the gold set in and point at it with VERDICT_EVAL_PATH (same as evaluateVerdicts):
 *   docker cp scripts/promoteVerdictJudge.ts <ctr>:/app/scripts/
 *   docker cp tests/fixtures/verdictEval.json <ctr>:/tmp/verdictEval.json
 *   docker exec -e VERDICT_EVAL_PATH=/tmp/verdictEval.json <ctr> \
 *     node --import tsx scripts/promoteVerdictJudge.ts            # dry-run
 *   docker exec -e VERDICT_EVAL_PATH=/tmp/verdictEval.json <ctr> \
 *     node --import tsx scripts/promoteVerdictJudge.ts --promote  # apply if it passes
 *
 * Usage:  node --import tsx scripts/promoteVerdictJudge.ts [--min-accuracy=0.9] [--promote] [--prompt=retrieva-verdict-judge]
 */
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const BASE =
  process.env.LANGFUSE_BASEURL || process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST;
const PUBLIC = process.env.LANGFUSE_PUBLIC_KEY;
const SECRET = process.env.LANGFUSE_SECRET_KEY;

function parseArgs(argv: string[]) {
  const a = { minAccuracy: 0.9, promote: false, prompt: 'retrieva-verdict-judge' };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--min-accuracy=')) a.minAccuracy = parseFloat(arg.split('=')[1]);
    else if (arg === '--promote') a.promote = true;
    else if (arg.startsWith('--prompt=')) a.prompt = arg.split('=')[1];
  }
  return a;
}

/** Run evaluateVerdicts.js against the `latest`-labelled judge; return its accuracy (0..1). */
function runBenchmark(): Promise<number> {
  return new Promise((resolve, reject) => {
    const evalScript = join(__dirname, 'evaluateVerdicts.js');
    // Set a min-accuracy of 0 on the child so it never exits non-zero on us — WE own the gate here;
    // the child is just the measurement. Force the judge onto the `latest` label.
    const child = spawn('node', ['--import', 'tsx', evalScript, '--min-accuracy=0'], {
      env: { ...process.env, LANGFUSE_PROMPT_LABEL: 'latest' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (d) => {
      const s = d.toString();
      out += s;
      process.stdout.write(s); // stream the benchmark output through so the operator sees it live
    });
    child.on('error', reject);
    child.on('close', (code) => {
      // Parse the "Accuracy: 0.957  (22/23)" line the benchmark prints.
      const m = out.match(/Accuracy:\s*([0-9.]+)/);
      if (!m) {
        reject(new Error(`could not parse accuracy from benchmark output (child exit ${code})`));
        return;
      }
      resolve(parseFloat(m[1]));
    });
  });
}

/** GET the version number that a given label currently points to. */
async function getVersionForLabel(prompt: string, label: string): Promise<number> {
  const url = `${BASE!.replace(/\/$/, '')}/api/public/v2/prompts/${encodeURIComponent(prompt)}?label=${encodeURIComponent(label)}`;
  const auth = Buffer.from(`${PUBLIC}:${SECRET}`).toString('base64');
  const res = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
  if (!res.ok) throw new Error(`GET prompt @${label} failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { version?: number };
  if (typeof body.version !== 'number') throw new Error(`prompt "${prompt}" has no version at label ${label}`);
  return body.version;
}

/** PATCH a prompt version to ADD a label (additive; `latest` is preserved by Langfuse). */
async function addLabel(prompt: string, version: number, label: string): Promise<string[]> {
  const url = `${BASE!.replace(/\/$/, '')}/api/public/v2/prompts/${encodeURIComponent(prompt)}/versions/${version}`;
  const auth = Buffer.from(`${PUBLIC}:${SECRET}`).toString('base64');
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ newLabels: [label] }),
  });
  if (!res.ok) throw new Error(`PATCH relabel failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { labels?: string[] };
  return body.labels || [];
}

async function main() {
  const args = parseArgs(process.argv);
  if (!BASE || !PUBLIC || !SECRET) {
    console.error('✗ LANGFUSE_BASEURL / LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY must be set.');
    process.exit(1);
  }

  console.log('='.repeat(66));
  console.log(`Promote gate: ${args.prompt}  (latest → production)  |  threshold acc >= ${args.minAccuracy}`);
  console.log(args.promote ? '  MODE: --promote (will relabel on PASS)' : '  MODE: dry-run (no relabel)');
  console.log('='.repeat(66));

  const accuracy = await runBenchmark();
  const pass = accuracy >= args.minAccuracy;

  console.log('\n' + '='.repeat(66));
  console.log(`  latest accuracy = ${accuracy.toFixed(3)}   threshold = ${args.minAccuracy}   => ${pass ? 'PASS' : 'FAIL'}`);

  if (!pass) {
    console.error(`\n✗ BLOCKED (below threshold): ${accuracy.toFixed(3)} < ${args.minAccuracy} — NOT promoted.`);
    process.exit(1);
  }

  if (!args.promote) {
    console.log(`\n✓ DRY-RUN: would promote (use --promote to apply). Nothing relabelled.`);
    process.exit(0);
  }

  // PASS + --promote: relabel the `latest` version as `production`.
  const version = await getVersionForLabel(args.prompt, 'latest');
  console.log(`\n  Promoting ${args.prompt} v${version} (currently labelled latest) → adding 'production'…`);
  const labels = await addLabel(args.prompt, version, 'production');
  console.log(`✓ PROMOTED: ${args.prompt} v${version} now labelled [${labels.join(', ')}].`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal:', err?.message || err);
  process.exit(1);
});

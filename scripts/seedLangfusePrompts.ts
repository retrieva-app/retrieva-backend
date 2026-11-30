#!/usr/bin/env node
/**
 * Seed / publish managed prompts to the retrieva Langfuse project (RTV-14 prompt management).
 *
 * Publishes the Git-committed baseline of a managed prompt as a new Langfuse version. This is the
 * ONE clean, version-controlled way to get a prompt INTO Langfuse — after that, iterate/calibrate
 * as new versions in the Langfuse UI and roll out by relabelling (dev=`latest`, prod=`production`),
 * with zero redeploy. Never edit a live prompt by hand-injecting text into a running pod.
 *
 * Label policy (governance): a freshly-seeded version is labelled `latest` only → it reaches the
 * DEV overlay (LANGFUSE_PROMPT_LABEL=latest). Promotion to PROD is a deliberate `production` relabel
 * in the UI AFTER the verdict benchmark (scripts/evaluateVerdicts.js) passes on dev — the seed never
 * auto-promotes to production.
 *
 * Run in-pod on dev (Langfuse is in-cluster):
 *   node --import tsx scripts/seedLangfusePrompts.ts [--name=retrieva-verdict-judge] [--also-production]
 */
import { VERDICT_JUDGE_SYSTEM_PROMPT } from '../prompts/assessmentPrompts.js';
import { RAG_SYSTEM_TEMPLATE, RAG_PROMPT_CONFIG } from '../prompts/ragPrompt.js';
import { CONTRACT_A30_SYSTEM_PROMPT, DORA_SYSTEM_PROMPT } from '../prompts/gapAnalysisPrompts.js';
import { VISION_CAPTION_PROMPT } from '../services/visionService.js';
import { APP_MAPPING_SYSTEM_PROMPT, GENERIC_INGESTION_SYSTEM_PROMPT } from '../prompts/discoveryPrompts.js';
import { RERANK_SYSTEM_PROMPT } from '../prompts/rerankPrompts.js';
import { CONTRACT_EXTRACTION_SYSTEM_PROMPT, ADOPTION_REQUEST_SYSTEM_PROMPT } from '../prompts/intakePrompts.js';
import { SUBPROVIDER_EXTRACT_SYSTEM_PROMPT } from '../prompts/concentrationPrompts.js';
import { QUESTIONNAIRE_SCORER_SYSTEM_PROMPT } from '../prompts/questionnairePrompts.js';
import { AMENDMENT_SYSTEM_PROMPT } from '../prompts/amendmentPrompts.js';
import { SURVEILLANCE_CLASSIFY_SYSTEM_PROMPT } from '../prompts/surveillancePrompts.js';
import {
  DDQ_FOLLOWUP_SYSTEM_PROMPT,
  DDQ_CONTRADICTION_SYSTEM_PROMPT,
  DDQ_DYNAMIC_SYSTEM_PROMPT,
} from '../prompts/ddqPrompts.js';
import {
  EXIT_BLUEPRINT_SYSTEM_PROMPT,
  EXIT_PROVIDER_MATCHING_SYSTEM_PROMPT,
  EXIT_REINTEGRATION_SYSTEM_PROMPT,
} from '../prompts/exitStrategyPrompts.js';
import { RAG_LLM_JUDGE_SYSTEM_PROMPT, CROSS_ENCODER_RERANK_SYSTEM_PROMPT } from '../prompts/ragJudgePrompts.js';

const BASE =
  process.env.LANGFUSE_BASEURL || process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST;
const PUBLIC = process.env.LANGFUSE_PUBLIC_KEY;
const SECRET = process.env.LANGFUSE_SECRET_KEY;

// The managed prompts this script can (re)seed from their Git baselines.
const SEEDABLE: Record<string, { prompt: string; config?: Record<string, unknown> }> = {
  'retrieva-verdict-judge': {
    prompt: VERDICT_JUDGE_SYSTEM_PROMPT,
    config: { temperature: 0, maxTokens: 1024 },
  },
  // RAG system prompt — templated ({{context}} / {{responseInstruction}}, Mustache); Langfuse infers the
  // variables from the text. Config mirrors the Git baseline (prompts/ragPrompt.ts).
  'retrieva-rag-system': {
    prompt: RAG_SYSTEM_TEMPLATE,
    config: RAG_PROMPT_CONFIG,
  },
  // Static prompts (no variables, no special model params — model stays env-routed).
  'retrieva-contract-a30-system': { prompt: CONTRACT_A30_SYSTEM_PROMPT },
  'retrieva-dora-gap-system': { prompt: DORA_SYSTEM_PROMPT },
  'retrieva-vision-caption': { prompt: VISION_CAPTION_PROMPT },
  // RTV-14 extension — remaining in-code system prompts brought under Langfuse. All static.
  'retrieva-app-mapping-system': { prompt: APP_MAPPING_SYSTEM_PROMPT },
  'retrieva-rerank-system': { prompt: RERANK_SYSTEM_PROMPT },
  'retrieva-contract-extraction-system': { prompt: CONTRACT_EXTRACTION_SYSTEM_PROMPT },
  'retrieva-adoption-request-system': { prompt: ADOPTION_REQUEST_SYSTEM_PROMPT },
  'retrieva-subprovider-extract-system': { prompt: SUBPROVIDER_EXTRACT_SYSTEM_PROMPT },
  'retrieva-questionnaire-scorer-system': { prompt: QUESTIONNAIRE_SCORER_SYSTEM_PROMPT },
  'retrieva-amendment-system': { prompt: AMENDMENT_SYSTEM_PROMPT },
  'retrieva-surveillance-classify-system': { prompt: SURVEILLANCE_CLASSIFY_SYSTEM_PROMPT },
  'retrieva-ddq-followup-system': { prompt: DDQ_FOLLOWUP_SYSTEM_PROMPT },
  'retrieva-ddq-contradiction-system': { prompt: DDQ_CONTRADICTION_SYSTEM_PROMPT },
  'retrieva-ddq-dynamic-system': { prompt: DDQ_DYNAMIC_SYSTEM_PROMPT },
  'retrieva-exit-blueprint-system': { prompt: EXIT_BLUEPRINT_SYSTEM_PROMPT },
  'retrieva-generic-ingestion-system': { prompt: GENERIC_INGESTION_SYSTEM_PROMPT },
  'retrieva-exit-provider-matching-system': { prompt: EXIT_PROVIDER_MATCHING_SYSTEM_PROMPT },
  'retrieva-cross-encoder-rerank-system': { prompt: CROSS_ENCODER_RERANK_SYSTEM_PROMPT },
  'retrieva-exit-reintegration-system': { prompt: EXIT_REINTEGRATION_SYSTEM_PROMPT },
  'retrieva-rag-llm-judge-system': { prompt: RAG_LLM_JUDGE_SYSTEM_PROMPT },
};

function parseArgs(argv: string[]) {
  const a = { name: 'retrieva-verdict-judge', alsoProduction: false };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--name=')) a.name = arg.split('=')[1];
    else if (arg === '--also-production') a.alsoProduction = true;
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!BASE || !PUBLIC || !SECRET) {
    console.error('✗ LANGFUSE_BASEURL / LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY must be set.');
    process.exit(1);
  }
  const seed = SEEDABLE[args.name];
  if (!seed) {
    console.error(`✗ No Git baseline registered for "${args.name}". Known: ${Object.keys(SEEDABLE).join(', ')}`);
    process.exit(1);
  }

  const { Langfuse } = await import('langfuse');
  const lf = new Langfuse({ publicKey: PUBLIC, secretKey: SECRET, baseUrl: BASE });

  const labels = args.alsoProduction ? ['latest', 'production'] : ['latest'];
  const created = await lf.createPrompt({
    name: args.name,
    type: 'text',
    prompt: seed.prompt,
    labels,
    config: seed.config || {},
  });
  await lf.flushAsync();

  console.log(`✓ Published "${args.name}" v${(created as { version?: number }).version ?? '?'} → labels [${labels.join(', ')}]`);
  console.log(`  ${seed.prompt.length} chars. Iterate future versions in the Langfuse UI, not in a pod.`);
  if (!args.alsoProduction)
    console.log('  Prod NOT touched — relabel this version `production` in the UI after the benchmark passes on dev.');
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal:', err?.message || err);
  process.exit(1);
});

/**
 * Prompt Manager (RTV-14 — Langfuse Prompt Management).
 *
 * Resolves managed prompts from the dedicated retrieva Langfuse project, with the
 * Git-committed template as a fallback so prompt management is never a runtime SPOF.
 *
 *   Langfuse (label-routed) → .compile(vars)  ── primary
 *   Git template           → mustache-lite    ── fallback (Langfuse off/down/absent)
 *
 * Label routing (one project, dev + prod): LANGFUSE_PROMPT_LABEL selects the version
 * — prod overlay = `production`, dev overlay = `latest`. Relabelling a version in the
 * Langfuse UI rolls a prompt out/back with zero redeploy.
 */

import { getLangfusePrompt } from './tracing.js';
import { RAG_SYSTEM_TEMPLATE, RAG_PROMPT_VARIABLES, RAG_PROMPT_CONFIG } from '../prompts/ragPrompt.js';
import {
  CONTRACT_A30_SYSTEM_PROMPT,
  DORA_SYSTEM_PROMPT,
} from '../prompts/gapAnalysisPrompts.js';
import { VERDICT_JUDGE_SYSTEM_PROMPT } from '../prompts/assessmentPrompts.js';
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
import logger from './logger.js';

const PROMPT_LABEL = process.env.LANGFUSE_PROMPT_LABEL || 'latest';
const RAG_PROMPT_NAME = 'retrieva-rag-system';
// Langfuse prompt names for the other managed prompts (static — no template vars).
export const PROMPT_NAMES = {
  rag: RAG_PROMPT_NAME,
  contractA30: 'retrieva-contract-a30-system',
  doraGap: 'retrieva-dora-gap-system',
  visionCaption: 'retrieva-vision-caption',
  verdictJudge: 'retrieva-verdict-judge',
  // Newly-managed system prompts (RTV-14 extension).
  appMapping: 'retrieva-app-mapping-system',
  rerank: 'retrieva-rerank-system',
  contractExtraction: 'retrieva-contract-extraction-system',
  adoptionRequest: 'retrieva-adoption-request-system',
  subproviderExtract: 'retrieva-subprovider-extract-system',
  questionnaireScorer: 'retrieva-questionnaire-scorer-system',
  amendment: 'retrieva-amendment-system',
  surveillanceClassify: 'retrieva-surveillance-classify-system',
  ddqFollowup: 'retrieva-ddq-followup-system',
  ddqContradiction: 'retrieva-ddq-contradiction-system',
  ddqDynamic: 'retrieva-ddq-dynamic-system',
  exitBlueprint: 'retrieva-exit-blueprint-system',
  genericIngestion: 'retrieva-generic-ingestion-system',
  exitProviderMatching: 'retrieva-exit-provider-matching-system',
  crossEncoderRerank: 'retrieva-cross-encoder-rerank-system',
  exitReintegration: 'retrieva-exit-reintegration-system',
  ragLlmJudge: 'retrieva-rag-llm-judge-system',
};

// The verdict judge runs at temperature 0 (deterministic grading). A Langfuse prompt-config edit
// may narrow model params within the safeModelParams clamp, but 0 is the governed default.
const VERDICT_JUDGE_CONFIG = { temperature: 0, maxTokens: 1024 };

// Guardrail bounds for params read from the (externally-editable) Langfuse prompt
// config — a bad/unbounded playground value can never reach prod (DORA change-safety).
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

interface ModelParams {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

function safeModelParams(cfg: Record<string, unknown> = {}): ModelParams {
  const out: ModelParams = {};
  if (typeof cfg.temperature === 'number') out.temperature = clamp(cfg.temperature, 0, 2);
  if (typeof cfg.topP === 'number') out.topP = clamp(cfg.topP, 0, 1);
  if (typeof cfg.top_p === 'number') out.topP = clamp(cfg.top_p, 0, 1); // accept snake_case from UI
  if (typeof cfg.maxTokens === 'number') out.maxTokens = clamp(Math.round(cfg.maxTokens), 1, 4096);
  if (typeof cfg.max_tokens === 'number') out.maxTokens = clamp(Math.round(cfg.max_tokens), 1, 4096);
  // NOTE: `model` in the prompt config is intentionally IGNORED — the model stays
  // env-routed (LLM_MODEL / intent alias) so a prompt edit can't bypass EU/governance.
  return out;
}

/** Minimal, dependency-free Mustache substitution for the Git fallback path. */
function renderMustacheLite(template: string, vars: Record<string, unknown> = {}) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_: string, key: string) =>
    key in vars && vars[key] !== null && vars[key] !== undefined ? String(vars[key]) : ''
  );
}

/**
 * Generic resolver: Langfuse-first (label-routed) with a Git-committed fallback.
 * Works for both templated prompts (pass `vars`) and static prompts (`vars={}`).
 *
 * @param {object}  o
 * @param {string}  o.name             Langfuse prompt name
 * @param {string}  o.fallbackTemplate Git-committed text (seed + runtime fallback)
 * @param {object}  [o.vars]           Mustache variables (empty for static prompts)
 * @param {object}  [o.fallbackConfig] default model params (null = don't manage params)
 * @returns {Promise<{ text: string, langfusePrompt: object|null, source: 'langfuse'|'git', label: string, modelParams: object }>}
 */
interface ResolveManagedPromptArgs {
  name: string;
  fallbackTemplate: string;
  vars?: Record<string, unknown>;
  fallbackConfig?: ModelParams | null;
}

// Fetch the managed Langfuse prompt, swallowing any error (outage/misconfig) → null so the Git fallback
// is always reachable. This is the whole point of prompt management — it must NEVER throw past here.
async function fetchLangfusePrompt(name: string): Promise<any> {
  try {
    return await getLangfusePrompt(name, { label: PROMPT_LABEL });
  } catch (e) {
    logger.warn('Langfuse prompt fetch failed — using Git fallback', {
      service: 'prompt-manager', name, error: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

// Compile a fetched Langfuse prompt → the resolved shape, or null if compile fails (→ Git fallback).
function compileManagedPrompt(lf: any, name: string, vars: Record<string, unknown>, fallbackConfig: any) {
  try {
    const text = lf.compile(vars); // static prompts: vars={} → returns text unchanged
    const base = safeModelParams(lf.config || {});
    const modelParams = fallbackConfig ? { ...fallbackConfig, ...base } : base;
    return { text, langfusePrompt: lf, source: 'langfuse', label: PROMPT_LABEL, modelParams };
  } catch (e) {
    logger.warn('Langfuse prompt.compile failed — using Git fallback', {
      service: 'prompt-manager', name, error: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

// Internal (de-exported, AUD-P1): resolved only by the per-prompt helpers in this module.
async function resolveManagedPrompt({
  name,
  fallbackTemplate,
  vars = {},
  fallbackConfig = null,
}: ResolveManagedPromptArgs) {
  const lf = await fetchLangfusePrompt(name);
  const compiled = lf ? compileManagedPrompt(lf, name, vars, fallbackConfig) : null;
  if (compiled) return compiled;
  return {
    text: renderMustacheLite(fallbackTemplate, vars),
    langfusePrompt: null,
    source: 'git',
    label: PROMPT_LABEL,
    modelParams: fallbackConfig ? { ...fallbackConfig } : {},
  };
}

/**
 * Resolve the RAG system prompt for one request. Keeps `systemText` (RAG callers use it).
 *
 * @param {object} vars  values for the template variables (context, responseInstruction)
 */
export async function resolveRagPrompt(vars: Record<string, unknown> = {}) {
  const safeVars: Record<string, unknown> = {};
  for (const v of RAG_PROMPT_VARIABLES) safeVars[v] = vars[v] ?? '';
  const r = await resolveManagedPrompt({
    name: RAG_PROMPT_NAME,
    fallbackTemplate: RAG_SYSTEM_TEMPLATE,
    vars: safeVars,
    fallbackConfig: RAG_PROMPT_CONFIG,
  });
  return { systemText: r.text, ...r };
}

/** Contract Art.30 review agent system prompt (static). */
export function resolveContractA30Prompt() {
  return resolveManagedPrompt({
    name: PROMPT_NAMES.contractA30,
    fallbackTemplate: CONTRACT_A30_SYSTEM_PROMPT,
  });
}

/** DORA gap-analysis agent system prompt (static). */
export function resolveDoraPrompt() {
  return resolveManagedPrompt({
    name: PROMPT_NAMES.doraGap,
    fallbackTemplate: DORA_SYSTEM_PROMPT,
  });
}

/** Vision figure-caption prompt (static). Fallback text passed by the caller. */
export function resolveVisionCaptionPrompt(fallbackTemplate: string) {
  return resolveManagedPrompt({ name: PROMPT_NAMES.visionCaption, fallbackTemplate });
}

/**
 * DORA verdict-judge system prompt (assessment engine, RTV-41/RTV-65). Static prompt, calibrated
 * against the labelled verdict gold set. Managed in Langfuse (label-routed dev=`latest`/
 * prod=`production`) so calibration is a UI relabel, not a redeploy; the Git constant is the fallback.
 */
export function resolveVerdictJudgePrompt() {
  return resolveManagedPrompt({
    name: PROMPT_NAMES.verdictJudge,
    fallbackTemplate: VERDICT_JUDGE_SYSTEM_PROMPT,
    fallbackConfig: VERDICT_JUDGE_CONFIG,
  });
}

// ── Newly-managed system prompts (RTV-14 extension) ─────────────────────────────
// All are STATIC (no template variables) — the user message is built in code at the call site. They
// are Langfuse-first with the Git baseline (imported above from the pure prompts/ modules) as fallback.

/** Discovery app→arrangement mapping system prompt (static). */
export function resolveAppMappingPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.appMapping, fallbackTemplate: APP_MAPPING_SYSTEM_PROMPT });
}

/** Evidence-passage reranker system prompt (static). */
export function resolveRerankPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.rerank, fallbackTemplate: RERANK_SYSTEM_PROMPT });
}

/** Contract-extraction intake system prompt (static). */
export function resolveContractExtractionPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.contractExtraction, fallbackTemplate: CONTRACT_EXTRACTION_SYSTEM_PROMPT });
}

/** Adoption-request (pre-contractual) intake system prompt (static). */
export function resolveAdoptionRequestPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.adoptionRequest, fallbackTemplate: ADOPTION_REQUEST_SYSTEM_PROMPT });
}

/** Sub-provider extraction system prompt (static). */
export function resolveSubproviderExtractPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.subproviderExtract, fallbackTemplate: SUBPROVIDER_EXTRACT_SYSTEM_PROMPT });
}

/** Questionnaire-scorer system prompt (static). */
export function resolveQuestionnaireScorerPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.questionnaireScorer, fallbackTemplate: QUESTIONNAIRE_SCORER_SYSTEM_PROMPT });
}

/** Contract-amendment (redliner) system prompt (static). */
export function resolveAmendmentPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.amendment, fallbackTemplate: AMENDMENT_SYSTEM_PROMPT });
}

/** Surveillance incident-triage classification system prompt (static). */
export function resolveSurveillanceClassifyPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.surveillanceClassify, fallbackTemplate: SURVEILLANCE_CLASSIFY_SYSTEM_PROMPT });
}

/** DDQ follow-up generation system prompt (static). */
export function resolveDdqFollowupPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.ddqFollowup, fallbackTemplate: DDQ_FOLLOWUP_SYSTEM_PROMPT });
}

/** DDQ contradiction-detection system prompt (static). */
export function resolveDdqContradictionPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.ddqContradiction, fallbackTemplate: DDQ_CONTRADICTION_SYSTEM_PROMPT });
}

/** DDQ dynamic-question generation system prompt (static). */
export function resolveDdqDynamicPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.ddqDynamic, fallbackTemplate: DDQ_DYNAMIC_SYSTEM_PROMPT });
}

/** Exit-strategy blueprint system prompt (static). */
export function resolveExitBlueprintPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.exitBlueprint, fallbackTemplate: EXIT_BLUEPRINT_SYSTEM_PROMPT });
}

/** Generic tabular-export ingestion mapping system prompt (static). */
export function resolveGenericIngestionPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.genericIngestion, fallbackTemplate: GENERIC_INGESTION_SYSTEM_PROMPT });
}

/** Exit-strategy provider-matching system prompt (static). */
export function resolveExitProviderMatchingPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.exitProviderMatching, fallbackTemplate: EXIT_PROVIDER_MATCHING_SYSTEM_PROMPT });
}

/** Cross-encoder (LLM) rerank system prompt (static). */
export function resolveCrossEncoderRerankPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.crossEncoderRerank, fallbackTemplate: CROSS_ENCODER_RERANK_SYSTEM_PROMPT });
}

/** Exit-strategy reintegration system prompt (static). */
export function resolveExitReintegrationPrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.exitReintegration, fallbackTemplate: EXIT_REINTEGRATION_SYSTEM_PROMPT });
}

/** RAG LLM-as-judge system prompt (static). */
export function resolveRagLlmJudgePrompt() {
  return resolveManagedPrompt({ name: PROMPT_NAMES.ragLlmJudge, fallbackTemplate: RAG_LLM_JUDGE_SYSTEM_PROMPT });
}

export const __testables = { renderMustacheLite, safeModelParams, PROMPT_LABEL, RAG_PROMPT_NAME };

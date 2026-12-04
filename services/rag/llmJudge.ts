/**
 * LLM as Judge Service
 *
 * Evaluates RAG answer quality using an LLM (mistral) for:
 * - Hallucination detection (is answer grounded in sources?)
 * - Relevance scoring (does answer address the question?)
 * - Completeness assessment (is answer comprehensive?)
 * - Citation verification (are sources correctly referenced?)
 *
 * @module services/rag/llmJudge
 */

import { ChatPromptTemplate } from '@langchain/core/prompts';
import { SystemMessage } from '@langchain/core/messages';

import { StringOutputParser } from '@langchain/core/output_parsers';
import { getJudgeLLM } from '../../config/llm.js';
import { resolveRagLlmJudgePrompt } from '../../config/promptManager.js';
import logger from '../../config/logger.js';

// Cached judge LLM instance
let cachedJudgeLLM: any = null;

async function getJudgeLLMInstance() {
  if (!cachedJudgeLLM) {
    cachedJudgeLLM = await getJudgeLLM();
  }
  return cachedJudgeLLM;
}

/**
 * @typedef {Object} JudgeEvaluation
 * @property {boolean} isGrounded - Whether answer is grounded in sources
 * @property {boolean} isRelevant - Whether answer addresses the question
 * @property {boolean} isComplete - Whether answer is comprehensive
 * @property {number} confidence - Overall confidence score (0-1)
 * @property {boolean} hasHallucinations - Whether hallucinations were detected
 * @property {string[]} issues - List of quality issues found
 * @property {string} reasoning - Judge's reasoning explanation
 * @property {number[]} citedSourceNumbers - Source numbers actually used
 */

/**
 * @typedef {Object} Source
 * @property {number} sourceNumber - Source index
 * @property {string} title - Document title
 * @property {string} [section] - Section within document
 */

/**
 * Build the judge ChatPromptTemplate from the (Langfuse-managed) system text. The system text is passed
 * as a LITERAL SystemMessage (no re-templating) so the JSON braces in it are never misparsed by
 * LangChain; only the user message is templated ({question}/{sources}/{answer}).
 */
function buildJudgePrompt(systemText: string) {
  return ChatPromptTemplate.fromMessages([
    new SystemMessage(systemText),
    [
      'user',
      `QUESTION: {question}

SOURCES PROVIDED:
{sources}

ANSWER TO EVALUATE:
{answer}

Evaluate this answer and respond with JSON only.`,
    ],
  ]);
}

/**
 * Format sources for the judge prompt.
 *
 * Prefer the full numbered-source CONTEXT (titles + content) when available so the judge can actually
 * VERIFY grounding against the source text — e.g. a numeric fact from the live register, or a specific
 * article clause — rather than guessing from titles alone (title-only made every specific/numeric claim
 * look "ungrounded"). Falls back to a titles-only list when no context is supplied.
 *
 * @param {Source[]} sources - Array of source objects
 * @param {string} context - The formatted context string (numbered sources with their content)
 * @returns {string} Formatted sources string
 */
function formatSourcesForJudge(sources: any[], context?: string) {
  if (context && context.trim()) return context;
  return sources
    .map((source: any, index: number) => {
      return `[Source ${source.sourceNumber || index + 1}]: ${source.title}${source.section ? ` - ${source.section}` : ''}`;
    })
    .join('\n');
}

/**
 * Parse JSON response from judge, handling potential formatting issues
 * @param {string} response - Raw response from judge LLM
 * @returns {Object} Parsed evaluation object
 */
function parseJudgeResponse(response: string) {
  try {
    // Try direct parse first
    return JSON.parse(response);
  } catch {
    // Try to extract JSON from response if wrapped in markdown or other text
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]);
      } catch {
        logger.warn('Failed to parse extracted JSON from judge response', {
          service: 'llm-judge',
          response: response.substring(0, 200),
        });
      }
    }

    // Return default failure evaluation
    return {
      isGrounded: false,
      isRelevant: false,
      isComplete: false,
      confidence: 0,
      hasHallucinations: true,
      issues: ['Failed to parse judge evaluation'],
      reasoning: 'Judge response parsing failed',
      citedSourceNumbers: [],
    };
  }
}

/**
 * Validate and normalize judge evaluation
 * @param {Object} evaluation - Raw evaluation from judge
 * @returns {JudgeEvaluation} Normalized evaluation
 */
function normalizeEvaluation(evaluation: any) {
  return {
    isGrounded: Boolean(evaluation.isGrounded),
    isRelevant: Boolean(evaluation.isRelevant),
    isComplete: Boolean(evaluation.isComplete),
    confidence: Math.max(0, Math.min(1, Number(evaluation.confidence) || 0)),
    hasHallucinations: Boolean(evaluation.hasHallucinations),
    issues: Array.isArray(evaluation.issues) ? evaluation.issues : [],
    reasoning: String(evaluation.reasoning || ''),
    citedSourceNumbers: Array.isArray(evaluation.citedSourceNumbers)
      ? evaluation.citedSourceNumbers.filter((n: unknown) => typeof n === 'number')
      : [],
  };
}

/**
 * Evaluate answer quality using LLM as Judge
 *
 * @param {string} question - The user's original question
 * @param {string} answer - The generated answer to evaluate
 * @param {Source[]} sources - The sources used for generation
 * @param {string} [context=''] - The formatted context string
 * @returns {Promise<JudgeEvaluation>} Evaluation results
 */
export async function evaluateAnswer(
  question: string,
  answer: string,
  sources: any[],
  context = ''
) {
  const startTime = Date.now();

  try {
    logger.info('Starting LLM Judge evaluation', {
      service: 'llm-judge',
      questionLength: question.length,
      answerLength: answer.length,
      sourcesCount: sources.length,
    });

    const judgeLlm = await getJudgeLLMInstance();
    const judgePrompt = buildJudgePrompt((await resolveRagLlmJudgePrompt()).text);
    const chain = judgePrompt.pipe(judgeLlm).pipe(new StringOutputParser());

    const response = await chain.invoke({
      question,
      answer,
      sources: formatSourcesForJudge(sources, context),
    });

    const rawEvaluation = parseJudgeResponse(response);
    const evaluation = normalizeEvaluation(rawEvaluation);

    logger.info('LLM Judge evaluation complete', {
      service: 'llm-judge',
      confidence: evaluation.confidence.toFixed(2),
      isGrounded: evaluation.isGrounded,
      hasHallucinations: evaluation.hasHallucinations,
      issuesCount: evaluation.issues.length,
      latencyMs: Date.now() - startTime,
    });

    return evaluation;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('LLM Judge evaluation failed', {
      service: 'llm-judge',
      error: message,
      latencyMs: Date.now() - startTime,
    });

    // Return conservative failure evaluation
    return {
      isGrounded: false,
      isRelevant: true, // Assume relevant to avoid unnecessary retries
      isComplete: false,
      confidence: 0.3,
      hasHallucinations: false, // Can't determine without evaluation
      issues: [`Judge evaluation failed: ${message}`],
      reasoning: 'Evaluation could not be completed due to error',
      citedSourceNumbers: [],
    };
  }
}

/**
 * Quick check if answer quality warrants a retry
 * Used to decide whether to fetch more context and regenerate
 *
 * @param {JudgeEvaluation} evaluation - The judge's evaluation
 * @param {number} [minConfidence=0.4] - Minimum confidence threshold
 * @returns {boolean} True if answer quality is too low
 */
export function shouldRetry(evaluation: any, minConfidence = 0.4) {
  // Retry if:
  // 1. Confidence is below threshold
  // 2. Hallucinations detected
  // 3. Answer is not grounded in sources
  return (
    evaluation.confidence < minConfidence || evaluation.hasHallucinations || !evaluation.isGrounded
  );
}

/**
 * Extract cited sources from evaluation
 * Maps source numbers to actual source objects
 *
 * @param {JudgeEvaluation} evaluation - The judge's evaluation
 * @param {Source[]} sources - All available sources
 * @returns {Source[]} Sources that were actually cited
 */
export function extractCitedSources(evaluation: any, sources: any[]) {
  if (!evaluation.citedSourceNumbers || evaluation.citedSourceNumbers.length === 0) {
    // Fallback: return all sources if judge didn't identify specific ones
    return sources;
  }

  return evaluation.citedSourceNumbers
    .map((num: number) => sources.find((s: any) => s.id === String(num) || s.sourceNumber === num))
    .filter(Boolean);
}

/**
 * Convert judge evaluation to validation result format
 * For compatibility with existing code that expects ValidationResult
 *
 * @param {JudgeEvaluation} evaluation - Judge evaluation
 * @returns {Object} Validation result in legacy format
 */
export function toValidationResult(evaluation: any) {
  return {
    isLowQuality: shouldRetry(evaluation),
    confidence: evaluation.confidence,
    issues: evaluation.issues,
    citationCount: evaluation.citedSourceNumbers.length,
    validCitationCount: evaluation.citedSourceNumbers.length,
    meetsMinConfidence: evaluation.confidence >= 0.4,
    // Extended fields from LLM Judge
    isGrounded: evaluation.isGrounded,
    isRelevant: evaluation.isRelevant,
    isComplete: evaluation.isComplete,
    hasHallucinations: evaluation.hasHallucinations,
    reasoning: evaluation.reasoning,
  };
}

export function extractCitedSourcesFromText(answer = '', sources: any[] = []) {
  if (!answer || sources.length === 0) return [];
  const found = new Set<number>();
  const regex = /\[Source\s+(\d+)\]/g;
  let match;
  while ((match = regex.exec(answer)) !== null) {
    const idx = Number(match[1]);
    if (idx >= 1 && idx <= sources.length) found.add(idx);
  }
  return Array.from(found)
    .sort((a, b) => a - b)
    .map((idx) => sources[idx - 1]);
}

export function buildSkippedJudgeValidation(citationCount = 0) {
  return {
    isLowQuality: false,
    confidence: 1,
    issues: [],
    citationCount,
    validCitationCount: citationCount,
    meetsMinConfidence: true,
    isGrounded: true,
    isRelevant: true,
    isComplete: true,
    hasHallucinations: false,
    reasoning: 'Skipped (RAG_CHAT_ASYNC_JUDGE)',
    judged: false,
  };
}

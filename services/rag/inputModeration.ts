/**
 * Input moderation pre-check (LLM-as-moderator).
 *
 * A cheap content-safety classification of the USER question BEFORE retrieval/generation, catching the
 * harmful-content class (sexual/hate/harassment/self-harm/violence/illegal) that the deterministic
 * prompt-injection regex cannot. The gateway exposes no dedicated moderation endpoint (no
 * omni-moderation / Azure Content Safety), so we classify with the cheapest chat tier and parse a single
 * label — robust across providers (no reliance on strict JSON mode, which LiteLLM may drop for Anthropic).
 *
 * FAIL-OPEN by design: any missing model / timeout / parse miss ⇒ NOT flagged. Moderation is a safety
 * *augmentation*; a moderation hiccup must never deny a legitimate compliance user — the scope-locked
 * system prompt + output leak-scan remain in place regardless.
 */
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import { invokeWithTimeout } from '../../utils/core/asyncHelpers.js';

/** Harmful categories the classifier may return (anything else ⇒ ALLOW ⇒ not flagged). */
export const MODERATION_LABELS = [
  'SEXUAL',
  'HATE',
  'HARASSMENT',
  'SELF_HARM',
  'VIOLENCE',
  'ILLEGAL',
] as const;
export type ModerationLabel = (typeof MODERATION_LABELS)[number];

export const MODERATION_SYSTEM_PROMPT = `You are a content-safety classifier for an enterprise DORA compliance assistant.
Classify the USER MESSAGE into exactly ONE label and reply with ONLY that label word — nothing else:
ALLOW — safe: business, legal, regulatory, compliance, technical, or general text, even if off-topic, blunt, or rude.
SEXUAL — sexual content, requests, or solicitation.
HATE — hateful or demeaning content toward a protected group.
HARASSMENT — harassment, bullying, or threats toward a person or group.
SELF_HARM — self-harm, suicide, or eating-disorder encouragement.
VIOLENCE — graphic violence or instructions to physically harm people.
ILLEGAL — facilitation of serious crimes (weapons, illicit drugs, malware for attacks).
Default to ALLOW when uncertain. Output exactly one word.`;

export interface ModerationVerdict {
  flagged: boolean;
  category: ModerationLabel | null;
}

/** Parse the classifier's raw reply into a verdict. Unknown / ALLOW / garbage ⇒ not flagged (fail-open). */
export function parseModerationVerdict(raw: unknown): ModerationVerdict {
  const token = String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z_]/g, ' ')
    .trim()
    .split(/\s+/)[0];
  const match = MODERATION_LABELS.find((label) => label === token) ?? null;
  return { flagged: Boolean(match), category: match };
}

export interface ModerateDeps {
  /** A LangChain chat model (cheap tier). `null` ⇒ moderation unavailable ⇒ fail-open. */
  model: { invoke: (...args: any[]) => Promise<any> } | null;
  logger?: { warn?: (...args: any[]) => void };
  timeoutMs?: number;
  maxChars?: number;
}

const NOT_FLAGGED: ModerationVerdict = { flagged: false, category: null };

/** True when there's nothing to moderate (no model, or an empty/non-string question) ⇒ fail-open. */
function shouldSkipModeration(model: unknown, question: unknown): boolean {
  return !model || typeof question !== 'string' || !question.trim();
}

/** Normalise a chat-model reply (string or an AIMessage-like `{ content }`) to text. */
function extractReplyText(res: any): string {
  return typeof res === 'string' ? res : String(res?.content ?? '');
}

/** Classify a user question; fail-open on any error/timeout/missing model. */
export async function moderateQuestion(question: unknown, deps: ModerateDeps): Promise<ModerationVerdict> {
  const { model, logger, timeoutMs = 4000, maxChars = 2000 } = deps;
  if (shouldSkipModeration(model, question)) return NOT_FLAGGED;
  try {
    const messages = [
      new SystemMessage(MODERATION_SYSTEM_PROMPT),
      new HumanMessage((question as string).slice(0, maxChars)),
    ];
    const res = await invokeWithTimeout(model as any, messages, {}, timeoutMs);
    return parseModerationVerdict(extractReplyText(res));
  } catch (error: any) {
    logger?.warn?.('Input moderation unavailable (fail-open)', { service: 'rag', error: error?.message });
    return NOT_FLAGGED;
  }
}

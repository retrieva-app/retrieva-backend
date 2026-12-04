/**
 * Rolling-summary conversation memory (copilot continuity).
 *
 * The copilot keeps the most-recent turns VERBATIM (token-budgeted) and folds everything OLDER into a
 * compact running summary stored on the conversation row, so a long thread keeps continuity without
 * re-feeding every message. The summary is conversational context ONLY — never a source of facts (those
 * re-derive from retrieval + the live register each turn), so it is not citable and is produced at low
 * temperature. It inherits the conversation's org/user/entity isolation (it lives on the conversation
 * row); the full message log stays intact for audit — this only trims what's fed to the model.
 */

// Last-N messages fetched as the verbatim-window candidates; the token budget trims within this.
export const RECENT_MSG_LIMIT = 12;
const RECENT_TOKEN_BUDGET = Number(process.env.RAG_MEMORY_RECENT_TOKENS) || 2500;

const approxTokens = (s: string | undefined): number => Math.ceil((s || '').length / 4);

interface RawMessage {
  role: string;
  content: string;
}

/**
 * Keep the most-recent messages that fit the token budget (oldest→newest in, oldest→newest out),
 * always retaining at least `minKeep` so a single huge message can't blank the window.
 */
export function budgetRecentWindow(
  messages: RawMessage[],
  { tokenBudget = RECENT_TOKEN_BUDGET, minKeep = 2 }: { tokenBudget?: number; minKeep?: number } = {}
): RawMessage[] {
  const kept: RawMessage[] = [];
  let tokens = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const t = approxTokens(messages[i].content);
    if (kept.length >= minKeep && tokens + t > tokenBudget) break;
    kept.unshift(messages[i]);
    tokens += t;
  }
  return kept;
}

interface UpdateSummaryDeps {
  conversation: { id: string; summary?: string | null; summaryMessageCount?: number; messageCount?: number };
  recentCount: number;
  messageRepo: { getMessagesSlice: (id: string, offset: number, limit: number) => Promise<RawMessage[]> };
  conversationRepo: {
    decryptSummary: (enc: string | null | undefined) => string | null;
    saveSummary: (id: string, v: { summary: string; summaryMessageCount: number }) => Promise<unknown>;
  };
  summarize: (existing: string, messages: RawMessage[]) => Promise<string>;
  logger?: { warn?: (msg: string, meta?: any) => void };
}

/**
 * Return the running summary for the turn, summarising + persisting any OLDER messages that have newly
 * fallen out of the recent window. Best-effort: on any failure it returns the prior summary (degraded,
 * never blocks the turn). No older-unsummarised messages → returns the existing summary unchanged (no
 * LLM call), which is the common case.
 */
/** Summarise the older slice [already, olderEnd) into the running summary + persist. */
async function foldOlderIntoSummary(
  deps: UpdateSummaryDeps,
  existing: string,
  already: number,
  olderEnd: number
): Promise<string> {
  const { conversation, messageRepo, conversationRepo, summarize } = deps;
  const slice = await messageRepo.getMessagesSlice(conversation.id, already, olderEnd - already);
  if (!slice.length) return existing;
  const merged = await summarize(existing, slice);
  if (!merged) return existing;
  await conversationRepo.saveSummary(conversation.id, {
    summary: merged,
    summaryMessageCount: olderEnd,
  });
  return merged;
}

export async function updateConversationSummary(deps: UpdateSummaryDeps): Promise<string> {
  const { conversation, recentCount, conversationRepo, logger } = deps;
  const existing = conversationRepo.decryptSummary(conversation.summary) || '';
  const already = conversation.summaryMessageCount || 0;
  const total = conversation.messageCount || 0;
  const olderEnd = Math.max(0, total - recentCount); // messages before the verbatim window
  if (olderEnd <= already) return existing; // nothing new has fallen out → no work, no LLM call

  try {
    return await foldOlderIntoSummary(deps, existing, already, olderEnd);
  } catch (e: any) {
    logger?.warn?.('Conversation summary update failed — using prior summary', {
      service: 'rag-memory',
      conversationId: conversation.id,
      error: e?.message,
    });
    return existing;
  }
}

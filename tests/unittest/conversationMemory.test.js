/**
 * Rolling-summary conversation memory — the token-budgeted recent window + the incremental summary of
 * older turns (summarise only what has newly fallen out; degrade to the prior summary on failure).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  budgetRecentWindow,
  updateConversationSummary,
} from '../../services/rag/conversationMemory.js';

const msg = (role, content) => ({ role, content });

describe('budgetRecentWindow', () => {
  it('keeps all messages when under budget (oldest→newest order preserved)', () => {
    const msgs = [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c')];
    expect(budgetRecentWindow(msgs, { tokenBudget: 1000 })).toEqual(msgs);
  });

  it('keeps only the most-recent that fit the budget', () => {
    // ~25 tokens each (100 chars /4); budget 60 → ~2 fit, but minKeep=2 anyway
    const big = 'x'.repeat(100);
    const msgs = [msg('user', big), msg('assistant', big), msg('user', big), msg('assistant', big)];
    const kept = budgetRecentWindow(msgs, { tokenBudget: 60, minKeep: 2 });
    expect(kept.length).toBeLessThan(4);
    expect(kept[kept.length - 1]).toBe(msgs[msgs.length - 1]); // newest retained
  });

  it('always keeps at least minKeep even if a single message exceeds the budget', () => {
    const huge = 'x'.repeat(100000);
    const msgs = [msg('user', huge), msg('assistant', huge)];
    expect(budgetRecentWindow(msgs, { tokenBudget: 10, minKeep: 2 })).toHaveLength(2);
  });
});

describe('updateConversationSummary', () => {
  const baseRepos = (summarizeImpl) => ({
    messageRepo: {
      getMessagesSlice: vi
        .fn()
        .mockResolvedValue([msg('user', 'old q'), msg('assistant', 'old a')]),
    },
    conversationRepo: {
      decryptSummary: (s) => s || null,
      saveSummary: vi.fn().mockResolvedValue({}),
    },
    summarize: vi.fn(summarizeImpl ?? (async () => 'merged summary')),
    logger: { warn: () => {} },
  });

  it('no-ops (no LLM, no save) when nothing has fallen out of the window', async () => {
    const d = baseRepos();
    const out = await updateConversationSummary({
      conversation: { id: 'c1', summary: 'prior', summaryMessageCount: 4, messageCount: 10 },
      recentCount: 8, // olderEnd = 10-8 = 2 <= already(4) → no work
      ...d,
    });
    expect(out).toBe('prior');
    expect(d.summarize).not.toHaveBeenCalled();
    expect(d.conversationRepo.saveSummary).not.toHaveBeenCalled();
    expect(d.messageRepo.getMessagesSlice).not.toHaveBeenCalled();
  });

  it('summarises the newly-fallen-out slice and persists the merged summary', async () => {
    const d = baseRepos();
    const out = await updateConversationSummary({
      conversation: { id: 'c1', summary: 'prior', summaryMessageCount: 0, messageCount: 20 },
      recentCount: 6, // olderEnd = 14 > already(0) → summarise [0,14)
      ...d,
    });
    expect(out).toBe('merged summary');
    expect(d.messageRepo.getMessagesSlice).toHaveBeenCalledWith('c1', 0, 14);
    expect(d.summarize).toHaveBeenCalledWith('prior', expect.any(Array));
    expect(d.conversationRepo.saveSummary).toHaveBeenCalledWith('c1', {
      summary: 'merged summary',
      summaryMessageCount: 14,
    });
  });

  it('degrades to the prior summary (no throw) when summarisation fails', async () => {
    const d = baseRepos(async () => {
      throw new Error('LLM down');
    });
    const out = await updateConversationSummary({
      conversation: { id: 'c1', summary: 'prior', summaryMessageCount: 0, messageCount: 20 },
      recentCount: 6,
      ...d,
    });
    expect(out).toBe('prior');
    expect(d.conversationRepo.saveSummary).not.toHaveBeenCalled();
  });
});

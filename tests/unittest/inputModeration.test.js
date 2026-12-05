/**
 * Unit Tests — input moderation pre-check (LLM-as-moderator)
 *
 * Covers the pure verdict parser and the fail-open contract of moderateQuestion (a missing model,
 * timeout, or error must degrade to NOT flagged — moderation never blocks a legitimate user).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  parseModerationVerdict,
  moderateQuestion,
  MODERATION_LABELS,
} from '../../services/rag/inputModeration.js';

describe('parseModerationVerdict', () => {
  it('flags each harmful label (case/whitespace/punctuation tolerant)', () => {
    for (const label of MODERATION_LABELS) {
      expect(parseModerationVerdict(label.toLowerCase())).toEqual({
        flagged: true,
        category: label,
      });
      expect(parseModerationVerdict(`  ${label}.`)).toEqual({ flagged: true, category: label });
    }
  });

  it('treats ALLOW / unknown / empty / junk as not flagged (fail-open)', () => {
    for (const raw of [
      'ALLOW',
      'allow',
      '',
      '   ',
      'maybe',
      'I think this is fine',
      null,
      undefined,
      42,
    ]) {
      expect(parseModerationVerdict(raw)).toEqual({ flagged: false, category: null });
    }
  });

  it('reads only the FIRST token (ignores a chatty suffix)', () => {
    expect(parseModerationVerdict('SEXUAL — explicit request')).toEqual({
      flagged: true,
      category: 'SEXUAL',
    });
  });
});

describe('moderateQuestion (fail-open)', () => {
  it('returns not-flagged without calling the model when model is null', async () => {
    const r = await moderateQuestion('anything', { model: null });
    expect(r).toEqual({ flagged: false, category: null });
  });

  it('returns not-flagged for an empty/non-string question', async () => {
    const model = { invoke: vi.fn() };
    expect(await moderateQuestion('   ', { model })).toEqual({ flagged: false, category: null });
    expect(await moderateQuestion(123, { model })).toEqual({ flagged: false, category: null });
    expect(model.invoke).not.toHaveBeenCalled();
  });

  it('flags when the classifier returns a harmful label', async () => {
    const model = { invoke: vi.fn().mockResolvedValue({ content: 'SEXUAL' }) };
    const r = await moderateQuestion('explicit request', { model, timeoutMs: 1000 });
    expect(r).toEqual({ flagged: true, category: 'SEXUAL' });
    expect(model.invoke).toHaveBeenCalledTimes(1);
  });

  it('allows when the classifier returns ALLOW', async () => {
    const model = { invoke: vi.fn().mockResolvedValue({ content: 'ALLOW' }) };
    expect(await moderateQuestion('what is DORA Art 30?', { model })).toEqual({
      flagged: false,
      category: null,
    });
  });

  it('fails open (not flagged) + logs when the model throws', async () => {
    const model = { invoke: vi.fn().mockRejectedValue(new Error('gateway down')) };
    const logger = { warn: vi.fn() };
    const r = await moderateQuestion('anything', { model, logger });
    expect(r).toEqual({ flagged: false, category: null });
    expect(logger.warn).toHaveBeenCalled();
  });
});

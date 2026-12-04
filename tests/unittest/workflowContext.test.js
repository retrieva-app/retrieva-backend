/**
 * buildWorkflowContext — the copilot's live DORA-register snapshot. Covers the happy path (dashboard +
 * concentration → a compact grounded block), the degrade paths (no org / no arrangements / a failing
 * source) that must yield '' so a chat turn is never broken, and the no-citation contract.
 */
import { describe, it, expect, vi } from 'vitest';
import { buildWorkflowContext } from '../../services/rag/workflowContext.js';

const silentLogger = { warn: () => {} };

const fullDashboard = {
  generatedAt: '2026-12-04T00:00:00.000Z',
  totals: { arrangements: 12, active: 9 },
  overdueReassessments: { total: 3, cif: 2, standard: 1, items: [] },
  freshness: { fresh: 4, aging: 2, stale: 2, neverAssessed: 1 },
  coverage: { total: 12, complete: 8, withGaps: 4, percent: 67 },
  upcomingDeadlines: {
    windowDays: 30,
    contractsExpired: 1,
    contractsExpiringSoon: 2,
    reassessmentsDueSoon: 3,
    items: [],
  },
};

const concentration = {
  providerConcentration: [
    { name: 'AWS', supportedFunctions: 5, weightedScore: 9 },
    { name: 'Azure', supportedFunctions: 3, weightedScore: 6 },
    { name: 'Datadog', supportedFunctions: 2, weightedScore: 4 },
    { name: 'Stripe', supportedFunctions: 1, weightedScore: 2 },
  ],
  sharedSubstrate: [{ name: 'AWS' }, { name: 'Azure' }],
  singlePointsOfFailure: [{ name: 'Core banking' }],
  coverage: {},
};

const deps = (dashboard, conc) => ({
  buildDashboard: vi.fn().mockResolvedValue(dashboard),
  analyzeOrganization: vi.fn().mockResolvedValue(conc),
  logger: silentLogger,
});

describe('buildWorkflowContext', () => {
  it('returns a compact grounded facts block from the dashboard + concentration', async () => {
    const out = await buildWorkflowContext(
      { organizationId: 'org-1' },
      deps(fullDashboard, concentration)
    );
    expect(out).toContain("this organisation's live DORA register of information shows");
    expect(out).toContain('12 ICT third-party arrangement(s) (9 active)');
    expect(out).toContain('3 overdue reassessment(s) (2 critical/important)');
    expect(out).toContain('register coverage 67%');
    expect(out).toContain('1 single point(s) of failure, 2 shared-substrate');
    // caps at the top 3 providers
    expect(out).toContain('AWS (supports 5 critical/important function(s))');
    expect(out).toContain('Datadog');
    expect(out).not.toContain('Stripe');
  });

  it('still renders (without a concentration line) when concentration fails', async () => {
    const d = deps(fullDashboard, null);
    d.analyzeOrganization = vi.fn().mockRejectedValue(new Error('graph down'));
    const out = await buildWorkflowContext({ organizationId: 'org-1' }, d);
    expect(out).toContain('12 ICT third-party arrangement(s)');
    expect(out).not.toContain('Concentration:');
  });

  it('returns empty string when there is no organization', async () => {
    const out = await buildWorkflowContext(
      { organizationId: null },
      deps(fullDashboard, concentration)
    );
    expect(out).toBe('');
  });

  it('returns empty string for a fresh org with no arrangements', async () => {
    const empty = { ...fullDashboard, totals: { arrangements: 0, active: 0 } };
    const out = await buildWorkflowContext({ organizationId: 'org-1' }, deps(empty, concentration));
    expect(out).toBe('');
  });

  it('returns empty string (never throws) when the dashboard source fails', async () => {
    const d = deps(fullDashboard, concentration);
    d.buildDashboard = vi.fn().mockRejectedValue(new Error('db down'));
    const out = await buildWorkflowContext({ organizationId: 'org-1' }, d);
    expect(out).toBe('');
  });
});

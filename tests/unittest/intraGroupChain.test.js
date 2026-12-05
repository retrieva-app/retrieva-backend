/**
 * Unit Tests — intra-group → external provider chain derivation (RTV-119).
 *
 * An intra_group arrangement (provider = HQ node) linked to its master (provider = vendor node) derives
 * the HQ→vendor dependency edge. Idempotent + non-clobbering + fail-open.
 */
import { describe, it, expect, vi } from 'vitest';
import { deriveProviderChainForArrangement } from '../../services/arrangement/intraGroupChain.js';

const INTRA = {
  id: 'a1',
  arrangementType: 'intra_group',
  masterArrangementId: 'master',
  providerId: 'hq',
};

function makeDeps({ master = { id: 'master', providerId: 'msft' }, edgeExists = false } = {}) {
  return {
    arrangementRepo: { findByIdInOrg: vi.fn().mockResolvedValue(master) },
    providerGraphRepo: {
      edgeExists: vi.fn().mockResolvedValue(edgeExists),
      createEdge: vi.fn(async (v) => ({ id: 'edge-1', ...v })),
    },
    logger: { warn: vi.fn() },
  };
}

const run = (deps, arrangement = INTRA) =>
  deriveProviderChainForArrangement(deps, { organizationId: 'org', arrangement });

describe('deriveProviderChainForArrangement', () => {
  it('derives the HQ→vendor edge (extracted + confirmed — a deterministic fact)', async () => {
    const deps = makeDeps();
    const edge = await run(deps);
    expect(deps.providerGraphRepo.createEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        parentNodeId: 'hq',
        childNodeId: 'msft',
        source: 'extracted',
        confirmed: true,
      })
    );
    expect(edge).toMatchObject({ parentNodeId: 'hq', childNodeId: 'msft' });
  });

  it('is a no-op for a non-intra_group arrangement', async () => {
    const deps = makeDeps();
    expect(await run(deps, { ...INTRA, arrangementType: 'external' })).toBeNull();
    expect(deps.arrangementRepo.findByIdInOrg).not.toHaveBeenCalled();
  });

  it('is a no-op when there is no master link', async () => {
    const deps = makeDeps();
    expect(await run(deps, { ...INTRA, masterArrangementId: null })).toBeNull();
  });

  it('skips when the master is missing', async () => {
    const deps = makeDeps({ master: null });
    expect(await run(deps)).toBeNull();
    expect(deps.providerGraphRepo.createEdge).not.toHaveBeenCalled();
  });

  it('respects an existing edge (never clobbers a confirmed relationship)', async () => {
    const deps = makeDeps({ edgeExists: true });
    expect(await run(deps)).toBeNull();
    expect(deps.providerGraphRepo.createEdge).not.toHaveBeenCalled();
  });

  it('skips a self-edge (HQ node == vendor node)', async () => {
    const deps = makeDeps({ master: { id: 'master', providerId: 'hq' } });
    expect(await run(deps)).toBeNull();
  });

  it('fails open (null + logs) when a repo throws', async () => {
    const deps = makeDeps();
    deps.arrangementRepo.findByIdInOrg.mockRejectedValue(new Error('db down'));
    expect(await run(deps)).toBeNull();
    expect(deps.logger.warn).toHaveBeenCalled();
  });
});

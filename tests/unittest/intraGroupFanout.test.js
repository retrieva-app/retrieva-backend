/**
 * Unit Tests — intra-group provision fan-out (RTV-117).
 *
 * Fan HQ's master arrangement out to its branches as linked intra_group rows; idempotent (skip a branch
 * that already holds the use); validate the master (exists / has a service / is held by a group entity).
 */
import { describe, it, expect, vi } from 'vitest';
import { fanOutIntraGroupProvision } from '../../services/arrangement/intraGroupFanout.js';

const MASTER = {
  id: 'master',
  legalEntityId: 'hq',
  businessFunctionId: 'fn-hq',
  ictServiceId: 'm365',
  arrangementType: 'external',
};
const HQ = { id: 'hq', name: 'HQ', lei: 'LEI-HQ', isGroupEntity: true };
const CHILDREN = [
  { id: 'fr', name: 'Branch-FR', parentEntityId: 'hq' },
  { id: 'de', name: 'Branch-DE', parentEntityId: 'hq' },
];

function makeDeps({ master = MASTER, hq = HQ, children = CHILDREN, existingDup = null } = {}) {
  const functions = [
    { id: 'fn-hq', legalEntityId: 'hq', name: 'IT ops', criticalOrImportant: false },
  ];
  const deps = {
    arrangementRepo: {
      findByIdInOrg: vi.fn().mockResolvedValue(master),
      findIntraGroupDuplicate: vi.fn().mockResolvedValue(existingDup),
      create: vi.fn(async (v) => ({ id: `arr-${v.legalEntityId}`, ...v })),
    },
    legalEntityRepo: {
      findByIdScoped: vi.fn().mockResolvedValue(hq),
      listByOrg: vi.fn().mockResolvedValue([hq, ...children]),
    },
    businessFunctionRepo: {
      listByEntity: vi.fn(async (_org, entityId) =>
        functions.filter((f) => f.legalEntityId === entityId)
      ),
      create: vi.fn(async (v) => ({ id: `fn-${v.legalEntityId}`, ...v })),
    },
    providerGraphRepo: {
      findOrCreateGroupProviderNode: vi
        .fn()
        .mockResolvedValue({ id: 'hq-node', legalEntityId: 'hq' }),
    },
    audit: vi.fn(),
  };
  return deps;
}

const run = (deps, args = {}) =>
  fanOutIntraGroupProvision(deps, {
    organizationId: 'org',
    masterArrangementId: 'master',
    ...args,
  });

describe('fanOutIntraGroupProvision', () => {
  it('fans out to ALL children as linked intra_group arrangements', async () => {
    const deps = makeDeps();
    const res = await run(deps);
    expect(res.created).toHaveLength(2);
    expect(res.skipped).toHaveLength(0);
    // every created row is intra_group, linked to the master, HQ as provider, sharing the master service
    for (const call of deps.arrangementRepo.create.mock.calls) {
      expect(call[0]).toMatchObject({
        arrangementType: 'intra_group',
        masterArrangementId: 'master',
        providerId: 'hq-node',
        ictServiceId: 'm365',
      });
    }
  });

  it('is idempotent — a branch that already holds the use is skipped', async () => {
    const deps = makeDeps({ existingDup: { id: 'pre-existing' } });
    const res = await run(deps);
    expect(res.created).toHaveLength(0);
    expect(res.skipped.sort()).toEqual(['de', 'fr']);
    expect(deps.arrangementRepo.create).not.toHaveBeenCalled();
  });

  it('targets a subset of branches when targetEntityIds is given', async () => {
    const deps = makeDeps();
    const res = await run(deps, { targetEntityIds: ['fr'] });
    expect(res.created).toHaveLength(1);
    expect(deps.arrangementRepo.create.mock.calls[0][0].legalEntityId).toBe('fr');
  });

  it('rejects a missing master (404)', async () => {
    const deps = makeDeps();
    deps.arrangementRepo.findByIdInOrg.mockResolvedValue(null);
    await expect(run(deps)).rejects.toThrowError(/not found/i);
  });

  it('rejects a master with no ICT service (400)', async () => {
    const deps = makeDeps({ master: { ...MASTER, ictServiceId: null } });
    await expect(run(deps)).rejects.toThrowError(/no ICT service/i);
  });

  it('rejects a master not held by a group entity (400)', async () => {
    const deps = makeDeps({ hq: { ...HQ, isGroupEntity: false } });
    await expect(run(deps)).rejects.toThrowError(/not held by a group entity/i);
  });
});

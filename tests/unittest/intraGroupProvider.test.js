/**
 * Unit Tests — intra-group provider resolution + write-time guard (ADR-0007, RTV-116).
 *
 * The invariant: intra_group ⟺ the provider node is a group provider (back-references a group entity).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  isGroupProviderNode,
  assertArrangementProviderValid,
  resolveGroupProviderNode,
} from '../../services/arrangement/intraGroupProvider.js';

describe('isGroupProviderNode', () => {
  it('is true only when legalEntityId is set', () => {
    expect(isGroupProviderNode({ legalEntityId: 'le-1' })).toBe(true);
    expect(isGroupProviderNode({ legalEntityId: null })).toBe(false);
    expect(isGroupProviderNode({})).toBe(false);
    expect(isGroupProviderNode(null)).toBe(false);
  });
});

describe('assertArrangementProviderValid (the guard)', () => {
  const group = { legalEntityId: 'hq-1' };
  const external = { legalEntityId: null };

  it('accepts the valid pairings', () => {
    expect(() => assertArrangementProviderValid('intra_group', group)).not.toThrow();
    expect(() => assertArrangementProviderValid('external', external)).not.toThrow();
  });

  it('rejects intra_group with a non-group provider (400)', () => {
    expect(() => assertArrangementProviderValid('intra_group', external)).toThrowError(
      /intra-group arrangement requires a group entity/i
    );
  });

  it('rejects external with a group provider (400)', () => {
    expect(() => assertArrangementProviderValid('external', group)).toThrowError(
      /cannot use a group entity/i
    );
  });
});

describe('resolveGroupProviderNode', () => {
  const makeDeps = (entity) => ({
    legalEntityRepo: { findByIdScoped: vi.fn().mockResolvedValue(entity) },
    providerGraphRepo: {
      findOrCreateGroupProviderNode: vi
        .fn()
        .mockResolvedValue({ id: 'node-1', legalEntityId: 'hq-1' }),
    },
  });
  const args = {
    organizationId: 'org-1',
    consumingLegalEntityId: 'branch-1',
    providerLegalEntityId: 'hq-1',
  };

  it('find-or-creates the group provider node for a valid group entity', async () => {
    const deps = makeDeps({ id: 'hq-1', name: 'HQ', lei: 'LEI-HQ', isGroupEntity: true });
    const node = await resolveGroupProviderNode(deps, args);
    expect(node).toEqual({ id: 'node-1', legalEntityId: 'hq-1' });
    expect(deps.providerGraphRepo.findOrCreateGroupProviderNode).toHaveBeenCalledWith('org-1', {
      legalEntityId: 'hq-1',
      name: 'HQ',
      lei: 'LEI-HQ',
    });
  });

  it('rejects self-provision (provider == consumer)', async () => {
    const deps = makeDeps({ id: 'branch-1', name: 'Branch', isGroupEntity: true });
    await expect(
      resolveGroupProviderNode(deps, { ...args, providerLegalEntityId: 'branch-1' })
    ).rejects.toThrowError(/cannot provide an intra-group service to itself/i);
  });

  it('rejects an unknown provider entity (404)', async () => {
    const deps = makeDeps(null);
    await expect(resolveGroupProviderNode(deps, args)).rejects.toThrowError(/not found/i);
    expect(deps.providerGraphRepo.findOrCreateGroupProviderNode).not.toHaveBeenCalled();
  });

  it('rejects a non-group entity as provider (400)', async () => {
    const deps = makeDeps({ id: 'hq-1', name: 'NotGroup', isGroupEntity: false });
    await expect(resolveGroupProviderNode(deps, args)).rejects.toThrowError(/not a group entity/i);
  });
});

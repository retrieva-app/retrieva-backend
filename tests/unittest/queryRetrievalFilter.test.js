/**
 * buildQdrantFilter — the tenant-isolation clause builder. Covers the legacy
 * single-workspace path AND the Phase 1 org-wide scope ({ workspaceIds }), whose
 * output must stay recognisable to the tenant-isolation defense layer.
 */
import { describe, it, expect } from 'vitest';
import { buildQdrantFilter } from '../../services/rag/queryRetrieval.js';
import { validateWorkspaceFilter } from '../../services/security/tenantIsolation.js';

describe('buildQdrantFilter — tenant scope', () => {
  it('single workspace → one metadata.workspaceId must-condition', () => {
    const f = buildQdrantFilter(null, 'ws-1');
    expect(f.must).toEqual([{ key: 'metadata.workspaceId', match: { value: 'ws-1' } }]);
    // and the defense layer accepts it
    expect(validateWorkspaceFilter(f)).toEqual({ valid: true, workspaceId: 'ws-1' });
  });

  it('org-wide set → a nested should OR across the workspace set', () => {
    const f = buildQdrantFilter(null, { workspaceIds: ['ws-1', 'ws-2'] });
    expect(f.must).toHaveLength(1);
    expect(f.must[0].should).toEqual([
      { key: 'metadata.workspaceId', match: { value: 'ws-1' } },
      { key: 'metadata.workspaceId', match: { value: 'ws-2' } },
    ]);
    expect(validateWorkspaceFilter(f).valid).toBe(true);
  });

  it('org-wide set drops empty/non-string ids', () => {
    const f = buildQdrantFilter(null, { workspaceIds: ['ws-1', '', null, 5] });
    expect(f.must[0].should).toEqual([{ key: 'metadata.workspaceId', match: { value: 'ws-1' } }]);
  });

  it('composes user filters on top of the org scope', () => {
    const f = buildQdrantFilter({ page: 3 }, { workspaceIds: ['ws-1'] });
    expect(f.must).toContainEqual({ key: 'metadata.page', match: { value: 3 } });
    expect(f.must[0].should).toBeDefined();
    expect(validateWorkspaceFilter(f).valid).toBe(true);
  });

  it('throws when no tenant scope is provided', () => {
    expect(() => buildQdrantFilter(null, '')).toThrow(/workspaceId is required/);
    expect(() => buildQdrantFilter(null, undefined)).toThrow(/workspaceId is required/);
    expect(() => buildQdrantFilter(null, {})).toThrow(/workspaceId is required/);
  });
});

import { describe, it, expect, vi } from 'vitest';

vi.mock('../../config/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  setTenantContext,
  getCurrentTenantId,
  getCurrentUserId,
  getCurrentOrganizationId,
} from '../../db/tenantContext.js';

describe('setTenantContext (B2)', () => {
  it('reads the active workspace from the X-Workspace-Id header', () => {
    const req = { headers: { 'x-workspace-id': 'ws-1' }, user: { userId: 'u1' } };
    let captured;
    setTenantContext(req, {}, () => {
      captured = { ws: getCurrentTenantId(), user: getCurrentUserId() };
    });
    expect(captured).toEqual({ ws: 'ws-1', user: 'u1' });
  });

  it('falls back to body, then query workspaceId', () => {
    let fromBody;
    setTenantContext({ headers: {}, body: { workspaceId: 'ws-b' } }, {}, () => {
      fromBody = getCurrentTenantId();
    });
    expect(fromBody).toBe('ws-b');

    let fromQuery;
    setTenantContext({ headers: {}, query: { workspaceId: 'ws-q' } }, {}, () => {
      fromQuery = getCurrentTenantId();
    });
    expect(fromQuery).toBe('ws-q');
  });

  it('prefers a loaded req.workspace over the header', () => {
    const req = {
      // Post-RTV-49 (Postgres): req.workspace is a Drizzle row with a string `id`
      // (the old Mongo `_id` ObjectId is gone).
      workspace: { id: 'ws-loaded' },
      headers: { 'x-workspace-id': 'ws-h' },
    };
    let ws;
    setTenantContext(req, {}, () => {
      ws = getCurrentTenantId();
    });
    expect(ws).toBe('ws-loaded');
  });

  it('still calls next() when there is no workspace or user', () => {
    const next = vi.fn();
    setTenantContext({ headers: {} }, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('exposes no tenant id outside of a request context', () => {
    expect(getCurrentTenantId()).toBeNull();
    expect(getCurrentOrganizationId()).toBeNull();
  });

  // Phase 1b: the org is the conversation tenant — resolved from the authenticated user.
  it('sets the organization context from req.user.organizationId', () => {
    const req = { headers: {}, user: { userId: 'u1', organizationId: 'org-1' } };
    let captured;
    setTenantContext(req, {}, () => {
      captured = { org: getCurrentOrganizationId(), user: getCurrentUserId() };
    });
    expect(captured).toEqual({ org: 'org-1', user: 'u1' });
  });

  it('runs an org-wide chat turn (org + user, no workspace) with a null workspace tenant', () => {
    const req = { headers: {}, user: { userId: 'u1', organizationId: 'org-1' } };
    let captured;
    setTenantContext(req, {}, () => {
      captured = { org: getCurrentOrganizationId(), ws: getCurrentTenantId() };
    });
    expect(captured).toEqual({ org: 'org-1', ws: null });
  });
});

/**
 * Request-scoped tenant context (RTV-49) — DB-agnostic.
 *
 * Extracted from the Mongoose-coupled services/tenantIsolation.js so the tenant
 * context survives the Mongo→Postgres cutover. The Mongoose pre-hook *plugin* is
 * replaced by explicit enforcement in the Drizzle TenantScopedRepository; this module
 * keeps only the AsyncLocalStorage context (workspaceId + userId) + the Express
 * middleware that populates it. No database import here on purpose.
 */
import { AsyncLocalStorage } from 'async_hooks';
import type { Request, Response, NextFunction } from 'express';

interface TenantStore {
  // The ORGANIZATION is the primary tenant (Phase 1b) — conversations are org-scoped so an
  // org-wide chat works. workspaceId remains for the optional workspace-scoped contextual
  // filtering + the existing X-Workspace-Id path.
  organizationId?: string;
  workspaceId?: string;
  userId?: string;
}

const tenantContext = new AsyncLocalStorage<TenantStore>();

/** Active workspace/tenant id, or null outside a request. */
export function getCurrentTenantId(): string | null {
  return tenantContext.getStore()?.workspaceId ?? null;
}

/** Active organization/tenant id, or null outside a request. */
export function getCurrentOrganizationId(): string | null {
  return tenantContext.getStore()?.organizationId ?? null;
}

/** Active user id, or null. */
export function getCurrentUserId(): string | null {
  return tenantContext.getStore()?.userId ?? null;
}

/** Run `fn` within a tenant context (all repo ops inside are auto-scoped). */
export function withTenantContext<T>(context: TenantStore, fn: () => T): T {
  return tenantContext.run(context, fn);
}

/**
 * Express middleware — set the tenant context from the request. Use AFTER auth +
 * workspace-loading middleware. X-Workspace-Id is how the frontend signals the active
 * workspace; fall back to a loaded workspace record / body / query.
 */
/**
 * Resolve the active workspace id from the request, in priority order:
 * loaded workspace record → X-Workspace-Id header → body → query.
 */
function resolveWorkspaceId(req: Request): string | undefined {
  const hdr = req.headers['x-workspace-id'];
  const headerId = Array.isArray(hdr) ? hdr[0] : hdr;
  const queryId = typeof req.query?.workspaceId === 'string' ? req.query.workspaceId : undefined;
  return (
    req.workspace?.id ||
    headerId ||
    (req.body?.workspaceId as string | undefined) ||
    queryId
  );
}

export function setTenantContext(req: Request, _res: Response, next: NextFunction): void {
  const workspaceId = resolveWorkspaceId(req);
  const userId = req.user?.userId;
  // Phase 1b: the org is the conversation tenant. Resolved from the authenticated user so
  // org-scoped repos (ConversationRepository) AND every op with the caller's org.
  const organizationId = req.user?.organizationId
    ? String(req.user.organizationId)
    : undefined;

  if (organizationId || workspaceId || userId) {
    tenantContext.run({ organizationId, workspaceId, userId }, () => next());
  } else {
    next();
  }
}

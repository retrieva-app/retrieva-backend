import type { Request, Response } from 'express';
import { catchAsync, sendSuccess, sendError } from '../../utils/index.js';
import { runReconciliation } from '../../services/reconciliation/reconciliationService.js';
import { reconciliationRepository, roleAssignmentRepository } from '../../repositories/index.js';

// Roles that may decide ANY reconciliation case regardless of routing (management-body / admin override).
const OVERRIDE_ROLES = new Set(['entity_admin', 'group_admin', 'group_risk']);

// SoD on the exception queue: a case may be decided only by a user who HOLDS its routed role (the
// responsible owner — which includes maker roles like `procurement` for the cases routed to them) or by
// an admin/risk override. This prevents an unrelated maker from closing another role's case.
async function mayDecideCase(userId: string, routedRole: string | null): Promise<boolean> {
  const rows = (await roleAssignmentRepository.findByUser(userId)) as Array<{ role: string }>;
  const roles = new Set(rows.map((r) => r.role));
  if ([...roles].some((r) => OVERRIDE_ROLES.has(r))) return true;
  return routedRole ? roles.has(routedRole) : false;
}

// SoD guard for a case decision → the denial message, or null if the caller may decide. Keeps the
// routed-role branching out of the handler.
async function sodDenial(existing: { routedRole?: string | null }, userId: string): Promise<string | null> {
  const routedRole = existing.routedRole ?? null;
  if (await mayDecideCase(userId, routedRole)) return null;
  return `This case is routed to '${routedRole ?? 'its owner'}' — you do not hold that role`;
}

// Cross-source reconciliation agent (RTV-gap-2) — ORG-scoped. Detects CONTRADICTIONS across the sources
// describing the same arrangement (contract terms, service/function records, supplier/provider data) and
// surfaces prioritised CASES into an inbox with the disagreeing sources + a proposed correction. It
// INFORMS: a human acknowledges / resolves / dismisses. The run is synchronous + deterministic.
const orgId = (req: Request) => req.user?.organizationId as string;
const requireOrg = (req: Request, res: Response) => {
  const id = orgId(req);
  if (!id) sendError(res, 400, 'No organization context for this user');
  return id;
};

// POST /api/v1/reconciliation/run — run the reconciliation (whole org, or ?arrangementId=…).
export const runReconciliationHandler = catchAsync(async (req: Request, res: Response) => {
  const organizationId = requireOrg(req, res);
  if (!organizationId) return;
  const arrangementId =
    (req.body?.arrangementId as string) || (req.query?.arrangementId as string) || undefined;
  const summary = await runReconciliation({
    organizationId,
    arrangementId,
    userId: req.user!.userId,
  });
  sendSuccess(res, 200, 'Reconciliation complete', summary);
});

// GET /api/v1/reconciliation — list cases (?status=open&arrangementId=…).
export const listReconciliationCases = catchAsync(async (req: Request, res: Response) => {
  const organizationId = requireOrg(req, res);
  if (!organizationId) return;
  const cases = await reconciliationRepository.listByOrg(organizationId, {
    status: (req.query?.status as string) || undefined,
    arrangementId: (req.query?.arrangementId as string) || undefined,
  });
  sendSuccess(res, 200, 'Reconciliation cases', { cases });
});

const DECISIONS = new Set(['acknowledged', 'resolved', 'dismissed']);

// PATCH /api/v1/reconciliation/:id — move a case through the inbox (acknowledge/resolve/dismiss).
export const decideReconciliationCase = catchAsync(async (req: Request, res: Response) => {
  const organizationId = requireOrg(req, res);
  if (!organizationId) return;
  const status = String(req.body?.status || '');
  if (!DECISIONS.has(status)) {
    return sendError(res, 400, 'status must be one of: acknowledged, resolved, dismissed');
  }
  const existing = await reconciliationRepository.getById(organizationId, String(req.params.id));
  if (!existing) return sendError(res, 404, 'Reconciliation case not found');
  // SoD: only the routed owner (or an admin/risk override) may decide this case.
  const denial = await sodDenial(existing as { routedRole?: string | null }, req.user!.userId);
  if (denial) return sendError(res, 403, denial);
  const updated = await reconciliationRepository.decide(organizationId, String(req.params.id), {
    status: status as 'acknowledged' | 'resolved' | 'dismissed',
    decidedBy: req.user!.userId,
    decisionReason: req.body?.decisionReason ? String(req.body.decisionReason) : null,
  });
  sendSuccess(res, 200, 'Reconciliation case updated', { case: updated });
});

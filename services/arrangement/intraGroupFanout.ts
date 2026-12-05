/**
 * Intra-group provision fan-out (RTV-117). Given HQ's master arrangement for an ICT service, generate
 * ONE intra_group arrangement per target branch — the branch's `intra_group` use linked back to the
 * master (`master_arrangement_id`, RTV-118) with HQ as the group provider (RTV-116). Idempotent: a branch
 * that already holds the reprovisioned use is skipped, so re-running after adding a branch creates only
 * the missing rows. Composed from injectable repos (no HTTP/DB coupling here → directly testable).
 */
import { AppError } from '../../utils/index.js';
import { deriveProviderChainForArrangement } from './intraGroupChain.js';

export interface FanOutDeps {
  arrangementRepo: {
    findByIdInOrg: (org: string, id: string) => Promise<any | null>;
    findIntraGroupDuplicate: (
      org: string,
      key: { legalEntityId: string; ictServiceId: string; masterArrangementId: string }
    ) => Promise<any | null>;
    create: (values: any) => Promise<any>;
  };
  legalEntityRepo: {
    findByIdScoped: (org: string, id: string) => Promise<any | null>;
    listByOrg: (org: string) => Promise<any[]>;
  };
  businessFunctionRepo: {
    listByEntity: (org: string, entityId: string) => Promise<any[]>;
    create: (values: any) => Promise<any>;
  };
  providerGraphRepo: {
    findOrCreateGroupProviderNode: (
      org: string,
      args: { legalEntityId: string; name: string; lei?: string | null }
    ) => Promise<any>;
    edgeExists: (org: string, parentNodeId: string, childNodeId: string) => Promise<boolean>;
    createEdge: (values: any) => Promise<any>;
  };
  audit?: (entry: any) => Promise<void>;
}

/** Validate the master + resolve HQ (its group entity), HQ's provider node, and the master's function. */
async function resolveFanOutContext(deps: FanOutDeps, organizationId: string, masterArrangementId: string) {
  const master = await deps.arrangementRepo.findByIdInOrg(organizationId, masterArrangementId);
  if (!master) throw new AppError('Master arrangement not found', 404);
  if (!master.ictServiceId) {
    throw new AppError('Cannot fan out an arrangement with no ICT service', 400);
  }
  const hq = await deps.legalEntityRepo.findByIdScoped(organizationId, master.legalEntityId);
  if (!hq?.isGroupEntity) {
    throw new AppError('The master arrangement is not held by a group entity (HQ)', 400);
  }
  const providerNode = await deps.providerGraphRepo.findOrCreateGroupProviderNode(organizationId, {
    legalEntityId: hq.id,
    name: hq.name,
    lei: hq.lei ?? null,
  });
  const fns = await deps.businessFunctionRepo.listByEntity(organizationId, hq.id);
  const masterFn = fns.find((f) => String(f.id) === String(master.businessFunctionId)) ?? null;
  return { master, hq, providerNode, masterFn };
}

/** The target branches: the explicit set (validated as HQ children) or ALL children of HQ. */
async function resolveTargetBranches(
  deps: FanOutDeps,
  organizationId: string,
  hq: any,
  targetEntityIds?: string[]
) {
  const all = await deps.legalEntityRepo.listByOrg(organizationId);
  const children = all.filter((e) => String(e.parentEntityId) === String(hq.id));
  if (!targetEntityIds?.length) return children;
  const picked = new Set(targetEntityIds.map(String));
  return children.filter((c) => picked.has(String(c.id)));
}

/** Find-or-create a branch-scoped business function mirroring the master's function name. */
async function resolveBranchFunction(
  deps: FanOutDeps,
  organizationId: string,
  branchId: string,
  masterFn: any
) {
  const name = masterFn?.name ?? 'ICT services';
  const existing = (await deps.businessFunctionRepo.listByEntity(organizationId, branchId)).find(
    (f) => f.name === name
  );
  if (existing) return existing;
  return deps.businessFunctionRepo.create({
    organizationId,
    legalEntityId: branchId,
    name,
    criticalOrImportant: Boolean(masterFn?.criticalOrImportant),
  });
}

/** Provision one branch's intra-group arrangement — idempotent (null when it already exists). */
async function provisionBranch(
  deps: FanOutDeps,
  { organizationId, branch, ctx, userId }: { organizationId: string; branch: any; ctx: any; userId?: string | null }
) {
  const { master, providerNode, masterFn } = ctx;
  const dup = await deps.arrangementRepo.findIntraGroupDuplicate(organizationId, {
    legalEntityId: branch.id,
    ictServiceId: master.ictServiceId,
    masterArrangementId: master.id,
  });
  if (dup) return null;
  const fn = await resolveBranchFunction(deps, organizationId, branch.id, masterFn);
  const created = await deps.arrangementRepo.create({
    organizationId,
    legalEntityId: branch.id,
    businessFunctionId: fn.id,
    providerId: providerNode.id,
    ictServiceId: master.ictServiceId,
    arrangementType: 'intra_group',
    masterArrangementId: master.id,
    lifecycleStatus: 'active',
    createdBy: userId ?? null,
  });
  await deps.audit?.({
    organizationId,
    actor: userId ?? null,
    action: 'arrangement.intra_group_fanout',
    targetType: 'arrangement',
    targetId: created.id,
    metadata: { master: master.id, entity: branch.id, service: master.ictServiceId },
  });
  // RTV-119: derive the HQ→vendor chain edge so concentration rolls the ultimate provider up.
  await deriveProviderChainForArrangement(deps, { organizationId, arrangement: created });
  return created.id;
}

/**
 * Fan an HQ master arrangement out to its branches as linked intra_group arrangements.
 * @returns { created: ids of new arrangements, skipped: branch ids that already had the use }
 */
export async function fanOutIntraGroupProvision(
  deps: FanOutDeps,
  {
    organizationId,
    masterArrangementId,
    targetEntityIds,
    userId,
  }: { organizationId: string; masterArrangementId: string; targetEntityIds?: string[]; userId?: string | null }
): Promise<{ created: string[]; skipped: string[] }> {
  const ctx = await resolveFanOutContext(deps, organizationId, masterArrangementId);
  const branches = await resolveTargetBranches(deps, organizationId, ctx.hq, targetEntityIds);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const branch of branches) {
    const id = await provisionBranch(deps, { organizationId, branch, ctx, userId });
    if (id) created.push(id);
    else skipped.push(branch.id);
  }
  return { created, skipped };
}

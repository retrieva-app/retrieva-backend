/**
 * Intra-group → external provider chain derivation (RTV-119). When a branch's intra_group arrangement
 * (provider = HQ's group node) links back to HQ's master arrangement (provider = the ultimate external
 * vendor, e.g. Microsoft), the branch's register must trace branch → HQ → Microsoft. This derives the
 * `provider_dependencies` edge HQ-node → vendor-node so concentration rolls the ultimate provider up
 * across the group — instead of a human hand-drawing it.
 *
 * Idempotent + non-clobbering: skips if ANY edge already exists between the two nodes (so a human
 * `confirmed` relationship is never overwritten). The derived edge is `confirmed=true` — it is a
 * DETERMINISTIC fact from the master link (not a guess), so concentration (which loads only confirmed
 * edges) rolls the ultimate provider up — while `source='extracted'` marks it system-derived (the class
 * a future retraction-on-removal would target, distinct from a human `source='manual'` edge).
 */
export interface DeriveChainDeps {
  arrangementRepo: { findByIdInOrg: (org: string, id: string) => Promise<any | null> };
  providerGraphRepo: {
    edgeExists: (org: string, parentNodeId: string, childNodeId: string) => Promise<boolean>;
    createEdge: (values: any) => Promise<any>;
  };
  logger?: { warn?: (...args: any[]) => void };
}

/** True for an intra_group arrangement that carries a master link (the only shape that derives a chain). */
function isIntraGroupLinked(arrangement: any): boolean {
  return Boolean(
    arrangement && arrangement.arrangementType === 'intra_group' && arrangement.masterArrangementId
  );
}

/** The HQ(parent)→vendor(child) node pair to link, or null when it can't/shouldn't be derived. */
function derivableNodes(arrangement: any, master: any): { parentNodeId: string; childNodeId: string } | null {
  const parentNodeId = arrangement.providerId; // HQ's group provider node
  const childNodeId = master?.providerId; // the ultimate external vendor node
  if (!parentNodeId || !childNodeId || parentNodeId === childNodeId) return null;
  return { parentNodeId, childNodeId };
}

/**
 * Derive the HQ→vendor edge implied by an intra_group arrangement's master link. Returns the created
 * edge, or `null` when nothing is derived (not intra_group, no master, missing/same nodes, edge exists).
 * Best-effort: a derivation failure is logged and swallowed — it must never break arrangement creation.
 */
export async function deriveProviderChainForArrangement(
  deps: DeriveChainDeps,
  { organizationId, arrangement }: { organizationId: string; arrangement: any }
): Promise<any | null> {
  if (!isIntraGroupLinked(arrangement)) return null;
  try {
    const master = await deps.arrangementRepo.findByIdInOrg(organizationId, arrangement.masterArrangementId);
    const nodes = master ? derivableNodes(arrangement, master) : null;
    if (!nodes) return null;
    // Respect any existing edge (incl. a human-confirmed one) — never clobber.
    if (await deps.providerGraphRepo.edgeExists(organizationId, nodes.parentNodeId, nodes.childNodeId)) {
      return null;
    }
    return await deps.providerGraphRepo.createEdge({
      organizationId,
      parentNodeId: nodes.parentNodeId,
      childNodeId: nodes.childNodeId,
      relationship: 'sub_processes_via',
      source: 'extracted',
      confidence: 1,
      confirmed: true,
    });
  } catch (error: any) {
    deps.logger?.warn?.('Intra-group chain derivation failed (non-fatal)', {
      service: 'arrangement',
      arrangementId: arrangement?.id,
      error: error?.message,
    });
    return null;
  }
}

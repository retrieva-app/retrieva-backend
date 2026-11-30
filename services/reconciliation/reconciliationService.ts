/**
 * Cross-source reconciliation — IO wrapper (RTV-gap-2).
 *
 * Loads the arrangement graph + the supplier/profile data for an org, assembles the per-arrangement
 * cross-source snapshot, runs the deterministic rules (`reconciliationRules`), and persists the
 * resulting contradiction cases to the reconciliation inbox (idempotent: refresh + auto-resolve stale).
 * This is the "detect contradictions between contracts, service records and supplier data" engine.
 *
 * Deterministic + traceable by design: each case records the disagreeing sources + their exact values,
 * so a reviewer can see WHY it fired. The evidence/semantic tier (contract-doc vs declared field) layers
 * on later; the structured cross-source checks here are the robust, testable core.
 */
import {
  arrangementRepository,
  businessFunctionRepository,
  providerGraphRepository,
  workspaceRepository,
  reconciliationRepository,
} from '../../repositories/index.js';
import { reconcileArrangement, type ReconciliationInput } from './reconciliationRules.js';
import logger from '../../config/logger.js';

function toIsoDate(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  return s.slice(0, 10); // 'YYYY-MM-DD…' → 'YYYY-MM-DD'
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Tiny nullable normalizers — keep the branches here (out of buildInput's complexity count).
const nn = <T>(v: T | undefined | null): T | null => v ?? null;
const strOrNull = (v: unknown): string | null => (v ? String(v) : null);

/** Assemble one arrangement's cross-source snapshot for the rules (pure; no DB). */
function buildReconciliationInput(a: any, bf: any, provider: any, ws: any): ReconciliationInput {
  return {
    arrangementId: String(a.id),
    label: provider?.displayName ?? String(a.id).slice(0, 8),
    lifecycleStatus: nn(a.lifecycleStatus),
    criticality: nn(a.criticality),
    dataResidency: nn(a.dataResidency),
    contractReference: nn(a.contractReference),
    contractEndDate: toIsoDate(a.contractEndDate),
    noticePeriodDays: toNum(a.noticePeriodDays),
    businessFunctionCriticalFlag: bf ? Boolean(bf.criticalOrImportant) : null,
    providerId: strOrNull(a.providerId),
    providerHasLei: Boolean(provider?.lei),
    // Provider country is authoritative on the node (F1/F4); fall back to the legacy vendor workspace.
    providerCountry: strOrNull(provider?.country) ?? strOrNull(ws?.country),
    vendorContractEnd: toIsoDate(ws?.contractEnd),
  };
}

/**
 * Run reconciliation for a whole org (or a single arrangement when `arrangementId` is given). Returns a
 * summary: how many arrangements were scanned and how many cases are currently open.
 */
export async function runReconciliation(opts: {
  organizationId: string;
  arrangementId?: string;
  userId?: string | null;
  now?: Date;
}) {
  const { organizationId, arrangementId, userId, now = new Date() } = opts;

  const [arrangements, businessFunctions, providerNodes] = await Promise.all([
    arrangementRepository.listByOrg(organizationId),
    businessFunctionRepository.listByOrg(organizationId),
    providerGraphRepository.listNodesByOrg(organizationId),
  ]);

  const bfById = new Map<string, any>(businessFunctions.map((b: any) => [String(b.id), b]));
  const provById = new Map<string, any>(providerNodes.map((p: any) => [String(p.id), p]));

  // Pull the vendor profiles (country + the second-opinion contract end) for the linked workspaces.
  const workspaceIds: string[] = [
    ...new Set<string>(
      providerNodes
        .map((p: any) => (p.workspaceId ? String(p.workspaceId) : null))
        .filter((id: string | null): id is string => id !== null)
    ),
  ];
  const workspaces = workspaceIds.length ? await workspaceRepository.findByIds(workspaceIds) : [];
  const wsById = new Map<string, any>((workspaces as any[]).map((w) => [String(w.id), w]));

  const scope = arrangementId
    ? arrangements.filter((a: any) => String(a.id) === arrangementId)
    : arrangements;

  let scanned = 0;
  let totalCases = 0;
  for (const a of scope) {
    const bf = bfById.get(String(a.businessFunctionId));
    const provider = provById.get(String(a.providerId));
    const ws = provider?.workspaceId ? wsById.get(String(provider.workspaceId)) : null;

    const input = buildReconciliationInput(a, bf, provider, ws);
    const drafts = reconcileArrangement(input, now);
    await reconciliationRepository.upsertCases({
      organizationId,
      arrangementId: input.arrangementId,
      providerId: input.providerId,
      drafts,
      createdBy: userId ?? null,
    });
    // Reconverge: close any previously-open case for this arrangement whose check no longer fires.
    await reconciliationRepository.autoResolveStale(
      organizationId,
      input.arrangementId,
      drafts.map((d) => d.checkType)
    );
    scanned += 1;
    totalCases += drafts.length;
  }

  const open = await reconciliationRepository.listByOrg(organizationId, { status: 'open' });
  logger.info('Cross-source reconciliation run', {
    service: 'reconciliation',
    organizationId,
    scanned,
    emitted: totalCases,
    open: open.length,
  });
  return { scanned, emitted: totalCases, open: open.length };
}

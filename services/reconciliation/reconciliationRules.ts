/**
 * Cross-source reconciliation — PURE rules (RTV-gap-2).
 *
 * The differentiated engine: detect CONTRADICTIONS between the heterogeneous sources that describe the
 * same ICT arrangement — the contract terms (arrangement-scoped), the service/business-function record,
 * the supplier/provider profile, and (for the AI tier) the evidence. This module is the deterministic
 * rule core (no DB/LLM/env) so it is trivially unit-testable and golden-fileable. The IO wrapper
 * `reconciliationService` loads the graph and calls in; the evidence/semantic checks layer on top.
 *
 * Each rule returns a DraftCase with: the check id, a severity, the disagreeing sources+values, a
 * human-readable reason, a PROPOSED CORRECTION, and the owning role to route it to. Rules are
 * CONSERVATIVE — they only fire on a genuine contradiction (two sources with incompatible values),
 * never on a merely-missing field (that is the completeness engine's job). A missing input ⇒ no case.
 */

export type Severity = 'high' | 'medium' | 'low';

export interface ReconciliationSourceRef {
  source: string; // 'arrangement' | 'vendor_profile' | 'business_function' | 'provider' | 'evidence'
  field: string;
  value: unknown;
  snippet?: string; // evidence passage (traceability) — only for evidence-sourced contradictions
}

export interface DraftCase {
  checkType: string;
  severity: Severity;
  reason: string;
  sources: ReconciliationSourceRef[];
  proposedCorrection: string;
  routedRole: string;
}

/** The per-arrangement cross-source snapshot the rules reconcile (assembled by the service). */
export interface ReconciliationInput {
  arrangementId: string;
  label: string;
  lifecycleStatus: string | null;
  criticality: string | null; // CIF: critical | important | standard
  dataResidency: string | null;
  // arrangement-scoped contract terms (RTV-gap-1)
  contractReference: string | null;
  contractEndDate: string | null; // ISO date
  noticePeriodDays: number | null;
  // the business function this arrangement supports
  businessFunctionCriticalFlag: boolean | null;
  // the supplier/provider profile (the OTHER source for the same provider)
  providerId: string | null;
  providerHasLei: boolean;
  providerCountry: string | null; // ISO-3166 alpha-2
  // the legacy vendor-profile contract end (the provider-global source — a second opinion)
  vendorContractEnd: string | null; // ISO date
}

const CIF = new Set(['critical', 'important']);
const EEA = new Set([
  // EU-27 + EEA (AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE + IS LI NO)
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV',
  'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO',
]);

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when a free-text data-residency clearly asserts EU/EEA. */
function residencyAssertsEu(residency: string): boolean {
  const r = residency.toLowerCase();
  return /\b(eu|eea|european union|europe)\b/.test(r);
}

/** Valid ISO date → Date, else null (keeps every rule null-safe). */
function parseDate(iso: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ── Rule 1: CIF flag mismatch — arrangement criticality vs its function's critical/important flag ──
function cifFlagMismatch(a: ReconciliationInput): DraftCase | null {
  if (a.criticality === null || a.businessFunctionCriticalFlag === null) return null;
  const arrIsCif = CIF.has(a.criticality);
  if (arrIsCif === a.businessFunctionCriticalFlag) return null;
  return {
    checkType: 'cif_flag_mismatch',
    severity: 'high',
    reason: arrIsCif
      ? `Arrangement is classified ${a.criticality} (critical/important) but its business function is NOT flagged critical-or-important — the function record and the arrangement disagree.`
      : `Arrangement is classified ${a.criticality} (not CIF) but its business function IS flagged critical-or-important — a CIF function should not hang off a non-CIF arrangement.`,
    sources: [
      { source: 'arrangement', field: 'criticality', value: a.criticality },
      { source: 'business_function', field: 'criticalOrImportant', value: a.businessFunctionCriticalFlag },
    ],
    proposedCorrection: arrIsCif
      ? 'Flag the business function critical-or-important, or re-classify the arrangement to standard.'
      : 'Re-classify the arrangement to critical/important to match its CIF function, or clear the function CIF flag.',
    routedRole: 'ict_risk_officer',
  };
}

// ── Rule 2: contract end source mismatch — arrangement contract end ≠ vendor-profile contract end ──
function contractEndSourceMismatch(a: ReconciliationInput): DraftCase | null {
  const arr = parseDate(a.contractEndDate);
  const vendor = parseDate(a.vendorContractEnd);
  if (!arr || !vendor) return null;
  if (Math.abs(arr.getTime() - vendor.getTime()) <= DAY_MS) return null; // same day → agree
  return {
    checkType: 'contract_end_source_mismatch',
    severity: 'medium',
    reason: `The arrangement's contract end date (${a.contractEndDate}) disagrees with the vendor profile's contract end date (${a.vendorContractEnd}) for the same provider — two sources, two dates.`,
    sources: [
      { source: 'arrangement', field: 'contractEndDate', value: a.contractEndDate },
      { source: 'vendor_profile', field: 'contractEnd', value: a.vendorContractEnd },
    ],
    proposedCorrection:
      'Confirm the governing contract end date against the signed agreement and align both records (the arrangement is the authoritative source per Art. 30).',
    routedRole: 'legal',
  };
}

// ── Rule 3: data residency vs provider country — declared EU residency but non-EEA provider country ──
function dataResidencyVsProviderCountry(a: ReconciliationInput): DraftCase | null {
  if (!a.dataResidency || !a.providerCountry) return null;
  if (!residencyAssertsEu(a.dataResidency)) return null;
  const country = a.providerCountry.toUpperCase();
  if (EEA.has(country)) return null;
  return {
    checkType: 'data_residency_vs_provider_country',
    severity: 'high',
    reason: `Data residency is declared EU/EEA ("${a.dataResidency}") but the provider is established in a non-EEA country (${country}) — a potential transfer/residency contradiction between the arrangement and the supplier record.`,
    sources: [
      { source: 'arrangement', field: 'dataResidency', value: a.dataResidency },
      { source: 'provider', field: 'country', value: country },
    ],
    proposedCorrection:
      'Verify where data is actually stored/processed; if non-EEA, record the transfer basis (SCCs/adequacy) or correct the residency declaration.',
    routedRole: 'dpo',
  };
}

// ── Rule 4: notice window already missed — notice period exceeds days remaining to contract end ──
function noticeWindowMissed(a: ReconciliationInput, now: Date): DraftCase | null {
  const end = parseDate(a.contractEndDate);
  if (!end || a.noticePeriodDays === null || a.noticePeriodDays <= 0) return null;
  const daysRemaining = (end.getTime() - now.getTime()) / DAY_MS;
  if (daysRemaining < 0) return null; // already expired → rule 5 handles that
  if (daysRemaining >= a.noticePeriodDays) return null; // window still open → ok
  return {
    checkType: 'notice_window_missed',
    severity: 'high',
    reason: `The termination notice period (${a.noticePeriodDays} days) is longer than the time left to the contract end (${Math.floor(daysRemaining)} days) — the window to give notice for this arrangement has effectively closed.`,
    sources: [
      { source: 'arrangement', field: 'noticePeriodDays', value: a.noticePeriodDays },
      { source: 'arrangement', field: 'contractEndDate', value: a.contractEndDate },
    ],
    proposedCorrection:
      'Decide now: serve termination notice immediately if exiting, or plan the renewal/auto-renewal — the clean-exit window has lapsed.',
    routedRole: 'legal',
  };
}

// ── Rule 5: lifecycle vs contract dates — active-but-expired, or prospect-but-already-signed ──
function lifecycleVsContractDate(a: ReconciliationInput, now: Date): DraftCase | null {
  const end = parseDate(a.contractEndDate);
  // active but the contract is already expired
  if (a.lifecycleStatus === 'active' && end && end.getTime() < now.getTime()) {
    return {
      checkType: 'lifecycle_vs_contract_date',
      severity: 'high',
      reason: `The arrangement is marked "active" but its contract ended on ${a.contractEndDate} — the lifecycle state and the contract record disagree.`,
      sources: [
        { source: 'arrangement', field: 'lifecycleStatus', value: a.lifecycleStatus },
        { source: 'arrangement', field: 'contractEndDate', value: a.contractEndDate },
      ],
      proposedCorrection:
        'Renew/re-contract (update the end date), or move the arrangement into exiting/exited to reflect reality.',
      routedRole: 'ict_risk_officer',
    };
  }
  // prospect/due_diligence but a signed contract reference + end date already exist
  if (
    (a.lifecycleStatus === 'prospect' || a.lifecycleStatus === 'due_diligence') &&
    a.contractReference &&
    end
  ) {
    return {
      checkType: 'lifecycle_vs_contract_date',
      severity: 'medium',
      reason: `The arrangement is still "${a.lifecycleStatus}" but a signed contract (ref ${a.contractReference}, ending ${a.contractEndDate}) is already recorded — pre-contract state contradicts the contract evidence.`,
      sources: [
        { source: 'arrangement', field: 'lifecycleStatus', value: a.lifecycleStatus },
        { source: 'arrangement', field: 'contractReference', value: a.contractReference },
      ],
      proposedCorrection:
        'Advance the arrangement to active (the contract is signed), or remove the premature contract data if it is not yet executed.',
      routedRole: 'procurement',
    };
  }
  return null;
}

// ── Rule 6: provider LEI missing on a contracted arrangement (RT.02.01 needs the provider LEI) ──
function providerLeiMissing(a: ReconciliationInput): DraftCase | null {
  const contracted = a.lifecycleStatus === 'active' || a.lifecycleStatus === 'under_review';
  if (!contracted || a.providerHasLei || !a.providerId) return null;
  return {
    checkType: 'provider_lei_missing',
    severity: a.criticality && CIF.has(a.criticality) ? 'high' : 'medium',
    reason:
      'This contracted arrangement’s provider has no Legal Entity Identifier (LEI) on record — the Register of Information (RT.02.01) requires the provider LEI.',
    sources: [
      { source: 'arrangement', field: 'lifecycleStatus', value: a.lifecycleStatus },
      { source: 'provider', field: 'lei', value: null },
    ],
    proposedCorrection: 'Look up and record the provider’s 20-character LEI (gleif.org) on the provider profile.',
    routedRole: 'procurement',
  };
}

/** Run every deterministic rule for one arrangement snapshot. `now` is injectable for testable time. */
export function reconcileArrangement(a: ReconciliationInput, now: Date = new Date()): DraftCase[] {
  const cases = [
    cifFlagMismatch(a),
    contractEndSourceMismatch(a),
    dataResidencyVsProviderCountry(a),
    noticeWindowMissed(a, now),
    lifecycleVsContractDate(a, now),
    providerLeiMissing(a),
  ];
  return cases.filter((c): c is DraftCase => c !== null);
}

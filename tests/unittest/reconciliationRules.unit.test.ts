/**
 * RTV-gap-2 — the cross-source reconciliation rules. Pure functions over the per-arrangement snapshot:
 * no DB/LLM. Each deterministic rule is asserted directly (it fires on a genuine contradiction between
 * two sources, and stays silent on agreement or a merely-missing field).
 */
import { describe, it, expect } from 'vitest';
import { reconcileArrangement, type ReconciliationInput } from '../../services/reconciliation/reconciliationRules.js';

const NOW = new Date('2026-06-15T00:00:00Z');

const base = (over: Partial<ReconciliationInput> = {}): ReconciliationInput => ({
  arrangementId: 'a1',
  label: 'Microsoft',
  lifecycleStatus: 'active',
  criticality: 'standard',
  dataResidency: null,
  contractReference: null,
  contractEndDate: null,
  noticePeriodDays: null,
  businessFunctionCriticalFlag: false,
  providerId: 'p1',
  providerHasLei: true,
  providerCountry: null,
  vendorContractEnd: null,
  ...over,
});

const checks = (a: ReconciliationInput) => reconcileArrangement(a, NOW).map((c) => c.checkType);

describe('reconcileArrangement — deterministic cross-source rules', () => {
  it('fires cif_flag_mismatch when a CIF arrangement hangs off a non-CIF function', () => {
    const cases = reconcileArrangement(base({ criticality: 'critical', businessFunctionCriticalFlag: false }), NOW);
    const cif = cases.find((c) => c.checkType === 'cif_flag_mismatch');
    expect(cif).toBeDefined();
    expect(cif?.severity).toBe('high');
    expect(cif?.sources).toHaveLength(2);
  });

  it('stays silent when arrangement criticality and function flag agree', () => {
    expect(checks(base({ criticality: 'critical', businessFunctionCriticalFlag: true }))).not.toContain('cif_flag_mismatch');
    expect(checks(base({ criticality: 'standard', businessFunctionCriticalFlag: false }))).not.toContain('cif_flag_mismatch');
  });

  it('fires contract_end_source_mismatch when arrangement and vendor-profile end dates disagree', () => {
    expect(checks(base({ contractEndDate: '2027-01-01', vendorContractEnd: '2026-01-01' }))).toContain('contract_end_source_mismatch');
  });

  it('does not fire contract_end mismatch when the two dates are the same day', () => {
    expect(checks(base({ contractEndDate: '2027-01-01', vendorContractEnd: '2027-01-01' }))).not.toContain('contract_end_source_mismatch');
  });

  it('fires data_residency_vs_provider_country for EU residency + non-EEA provider', () => {
    const c = reconcileArrangement(base({ dataResidency: 'EU only', providerCountry: 'US' }), NOW);
    expect(c.map((x) => x.checkType)).toContain('data_residency_vs_provider_country');
    expect(c.find((x) => x.checkType === 'data_residency_vs_provider_country')?.routedRole).toBe('dpo');
  });

  it('does not fire residency rule when the provider IS in the EEA', () => {
    expect(checks(base({ dataResidency: 'EU', providerCountry: 'DE' }))).not.toContain('data_residency_vs_provider_country');
  });

  it('fires notice_window_missed when the notice period exceeds the days left to contract end', () => {
    // contract ends 2026-06-20 (5 days out), notice period 90 days → window closed
    expect(checks(base({ contractEndDate: '2026-06-20', noticePeriodDays: 90 }))).toContain('notice_window_missed');
  });

  it('does not fire notice_window_missed when the window is still open', () => {
    expect(checks(base({ contractEndDate: '2027-06-20', noticePeriodDays: 90 }))).not.toContain('notice_window_missed');
  });

  it('fires lifecycle_vs_contract_date for an active-but-expired contract', () => {
    expect(checks(base({ lifecycleStatus: 'active', contractEndDate: '2026-01-01' }))).toContain('lifecycle_vs_contract_date');
  });

  it('fires lifecycle_vs_contract_date for a prospect that already has a signed contract', () => {
    expect(
      checks(base({ lifecycleStatus: 'prospect', contractReference: 'MSA-123', contractEndDate: '2028-01-01' }))
    ).toContain('lifecycle_vs_contract_date');
  });

  it('fires provider_lei_missing on a contracted arrangement whose provider has no LEI', () => {
    expect(checks(base({ lifecycleStatus: 'active', providerHasLei: false }))).toContain('provider_lei_missing');
  });

  it('does not fire provider_lei_missing for a prospect (not yet contracted)', () => {
    expect(checks(base({ lifecycleStatus: 'prospect', providerHasLei: false }))).not.toContain('provider_lei_missing');
  });

  it('returns NO cases for a fully-consistent arrangement', () => {
    const clean = base({
      criticality: 'critical',
      businessFunctionCriticalFlag: true,
      dataResidency: 'EU',
      providerCountry: 'FR',
      contractEndDate: '2028-01-01',
      vendorContractEnd: '2028-01-01',
      noticePeriodDays: 90,
      providerHasLei: true,
      lifecycleStatus: 'active',
    });
    expect(reconcileArrangement(clean, NOW)).toHaveLength(0);
  });
});

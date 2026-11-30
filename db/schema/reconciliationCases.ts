// reconciliationCases (RTV-gap-2) — the CROSS-SOURCE reconciliation inbox. The differentiated engine
// detects CONTRADICTIONS between heterogeneous sources describing the same arrangement: the contract
// terms (now arrangement-scoped), the service/business-function records, the supplier/provider profile,
// and the uploaded evidence. Where two sources disagree (e.g. the arrangement says data residency = EU
// but the provider's country is US; the arrangement contract end ≠ the vendor profile's contract end; a
// critical arrangement hangs off a non-critical function), a prioritised CASE lands here with: the
// disagreeing sources + their values, a human-readable reason, a PROPOSED CORRECTION, and the owning
// role it is routed to. It INFORMS — a human acknowledges / resolves / dismisses (false positive). Dedup
// on (org, arrangement, check) so a re-run is idempotent (an auto-resolved case reopens if it reappears).
import { pgTable, uuid, text, jsonb, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { reconciliationStatusEnum } from './enums.js';
import { organizations } from './organizations.js';
import { arrangements } from './arrangements.js';
import { providerNodes } from './providerDependencies.js';
import { users } from './users.js';

export const reconciliationCases = pgTable(
  'reconciliation_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    // the arrangement whose cross-source values disagree (the anchor of the case).
    arrangementId: uuid('arrangement_id')
      .notNull()
      .references(() => arrangements.id, { onDelete: 'cascade' }),
    // the provider involved (optional — only for provider-sourced contradictions).
    providerId: uuid('provider_id').references(() => providerNodes.id, { onDelete: 'set null' }),
    // the reconciliation check that fired (text, not an enum, so new checks need no migration — the
    // brief's "Rules + AI": the rule set grows). e.g. 'cif_flag_mismatch', 'contract_end_source_mismatch'.
    checkType: text('check_type').notNull(),
    severity: text('severity').notNull().default('medium'), // high | medium | low
    reason: text('reason').notNull().default(''), // the human-readable contradiction
    // [{ source, field, value }] — the disagreeing sources + the exact values that conflict. For
    // evidence-sourced contradictions each entry may also carry a { snippet } (traceability).
    sources: jsonb('sources').notNull().default([]),
    proposedCorrection: text('proposed_correction').notNull().default(''), // the suggested fix for the human
    routedRole: text('routed_role'), // the owning domain role (e.g. 'legal', 'dpo', 'ict_risk_officer')
    status: reconciliationStatusEnum('status').notNull().default('open'),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionReason: text('decision_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('reconciliation_cases_org_status_idx').on(t.organizationId, t.status),
    index('reconciliation_cases_arrangement_idx').on(t.arrangementId),
    uniqueIndex('reconciliation_cases_dedup_idx').on(
      t.organizationId,
      t.arrangementId,
      t.checkType
    ),
  ]
);

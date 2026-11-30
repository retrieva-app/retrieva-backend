// ReconciliationRepository (RTV-gap-2) — owns the cross-source reconciliation inbox
// (reconciliation_cases). Idempotent: `upsertCases` refreshes a case's detail in place (dedup on
// org+arrangement+check), and `autoResolveStale` closes cases whose contradiction no longer fires — so
// a re-run reconverges without duplicates. Reads are org + RTV-54 entity-scoped. Cases INFORM: a human
// moves them open → acknowledge / resolve / dismiss (false positive); human decisions are sticky.
import { and, eq, desc, inArray, notInArray, sql } from 'drizzle-orm';
import { getDb } from '../../config/db.js';
import { reconciliationCases } from '../../db/schema/index.js';
import { entityScopeCondition } from '../../services/security/entityScope.js';
import type { DraftCase } from '../../services/reconciliation/reconciliationRules.js';

export class ReconciliationRepository {
  private _db?: ReturnType<typeof getDb>;
  constructor({ db }: { db?: ReturnType<typeof getDb> } = {}) {
    this._db = db;
  }
  get db() {
    return this._db || getDb();
  }

  /**
   * Insert/refresh the drafts for one arrangement. On conflict (org, arrangement, check) the case's
   * CONTENT is refreshed (severity/reason/sources/proposed-correction/role) but its STATUS and human
   * decision are left untouched — a reviewer's acknowledge/resolve/dismiss is sticky across re-runs.
   */
  async upsertCases(opts: {
    organizationId: string;
    arrangementId: string;
    providerId: string | null;
    drafts: DraftCase[];
    createdBy?: string | null;
  }) {
    const { organizationId, arrangementId, providerId, drafts, createdBy } = opts;
    if (!drafts.length) return [];
    return this.db
      .insert(reconciliationCases)
      .values(
        drafts.map((d) => ({
          organizationId,
          arrangementId,
          providerId: providerId ?? null,
          checkType: d.checkType,
          severity: d.severity,
          reason: d.reason,
          sources: d.sources as object,
          proposedCorrection: d.proposedCorrection,
          routedRole: d.routedRole,
          createdBy: createdBy ?? null,
          status: 'open' as const,
        }))
      )
      .onConflictDoUpdate({
        target: [
          reconciliationCases.organizationId,
          reconciliationCases.arrangementId,
          reconciliationCases.checkType,
        ],
        set: {
          severity: sql`excluded.severity`,
          reason: sql`excluded.reason`,
          sources: sql`excluded.sources`,
          proposedCorrection: sql`excluded.proposed_correction`,
          routedRole: sql`excluded.routed_role`,
          providerId: sql`excluded.provider_id`,
          updatedAt: new Date(),
        },
      })
      .returning();
  }

  /**
   * Auto-resolve OPEN/ACKNOWLEDGED cases for an arrangement whose contradiction no longer fires (the
   * current run did not emit that check) — the completeness-style reconvergence. Already resolved/
   * dismissed cases are left alone. Pass the check types that DID fire this run.
   */
  async autoResolveStale(
    organizationId: string,
    arrangementId: string,
    activeCheckTypes: string[]
  ) {
    const conds = [
      eq(reconciliationCases.organizationId, organizationId),
      eq(reconciliationCases.arrangementId, arrangementId),
      inArray(reconciliationCases.status, ['open', 'acknowledged'] as const),
    ];
    // Only auto-resolve checks NOT in the active set (an empty set resolves ALL open cases for the arr).
    if (activeCheckTypes.length) {
      conds.push(notInArray(reconciliationCases.checkType, activeCheckTypes));
    }
    return this.db
      .update(reconciliationCases)
      .set({ status: 'resolved', decidedAt: new Date(), updatedAt: new Date() })
      .where(and(...conds))
      .returning();
  }

  async listByOrg(organizationId: string, opts: { status?: string; arrangementId?: string } = {}) {
    const conds = [
      eq(reconciliationCases.organizationId, organizationId),
      entityScopeCondition(reconciliationCases.organizationId, { action: 'arrangement:read' }),
    ];
    if (opts.arrangementId) conds.push(eq(reconciliationCases.arrangementId, opts.arrangementId));
    if (opts.status) conds.push(eq(reconciliationCases.status, opts.status as 'open'));
    return this.db
      .select()
      .from(reconciliationCases)
      .where(and(...conds))
      .orderBy(desc(reconciliationCases.createdAt));
  }

  async getById(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(reconciliationCases)
      .where(
        and(
          eq(reconciliationCases.id, id),
          eq(reconciliationCases.organizationId, organizationId),
          entityScopeCondition(reconciliationCases.organizationId, { action: 'arrangement:read' })
        )
      );
    return row ?? null;
  }

  /** Move a case through the inbox. resolve/dismiss stamp decidedBy/decidedAt + reason (terminal). */
  async decide(
    organizationId: string,
    id: string,
    decision: {
      status: 'acknowledged' | 'resolved' | 'dismissed';
      decidedBy?: string | null;
      decisionReason?: string | null;
    }
  ) {
    const { status, decidedBy, decisionReason } = decision;
    const terminal = status === 'resolved' || status === 'dismissed';
    const [row] = await this.db
      .update(reconciliationCases)
      .set({
        status,
        decidedBy: terminal ? (decidedBy ?? null) : null,
        decidedAt: terminal ? new Date() : null,
        decisionReason: decisionReason ?? null,
      })
      .where(
        and(eq(reconciliationCases.id, id), eq(reconciliationCases.organizationId, organizationId))
      )
      .returning();
    return row ?? null;
  }
}

export const reconciliationRepository = new ReconciliationRepository();

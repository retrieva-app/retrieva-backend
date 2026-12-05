/**
 * RTV-117 — intra-group provision fan-out, L2 on real Postgres. Proves the real path: fanning HQ's
 * master arrangement out to its branches creates one linked intra_group arrangement per branch (HQ as
 * the group provider, master_arrangement_id set), is idempotent on re-run, and the register then shows
 * the B_02.03 links.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, eq } from 'drizzle-orm';
import { startPg, stopPg } from './pgSetup.js';
import { connectPg, disconnectPg, getDb } from '../../config/db.js';
import { runMigrations } from '../../db/migrate.js';
import {
  users,
  organizations,
  roleAssignments,
  legalEntities,
  providerNodes,
  providerDependencies,
  arrangements,
} from '../../db/schema/index.js';
import { confirmProposal } from '../../services/intake/arrangementIntakeService.js';
import { fanOutIntraGroupProvision } from '../../services/arrangement/intraGroupFanout.js';
import { buildRegister } from '../../services/registerProjectionService.js';
import { analyzeOrganization } from '../../services/concentrationService.js';
import {
  arrangementRepository,
  legalEntityRepository,
  businessFunctionRepository,
  providerGraphRepository,
} from '../../repositories/index.js';
import { resolveEntityScope } from '../../services/security/entityScope.js';
import { runWithEntityScope } from '../../db/entityContext.js';

let db: any;
let org: any;
let user: any;
let hq: any;
let scope: any;

const deps = {
  arrangementRepo: arrangementRepository,
  legalEntityRepo: legalEntityRepository,
  businessFunctionRepo: businessFunctionRepository,
  providerGraphRepo: providerGraphRepository,
};

describe('RTV-117 — intra-group fan-out (real pg)', () => {
  beforeAll(async () => {
    await startPg();
    await connectPg();
    await runMigrations();
    db = getDb();
  });
  afterAll(async () => {
    await disconnectPg();
    await stopPg();
  });
  beforeEach(async () => {
    await db.execute(
      sql`truncate table reportability_determinations, cmdb_asset_refs, evidence, arrangements, business_functions, ict_services, provider_dependencies, provider_nodes, legal_entities, role_assignments, organizations, users restart identity cascade`
    );
    [user] = await db
      .insert(users)
      .values({ email: `u-${randomUUID()}@x.io`, password: 'h', name: 'n' })
      .returning();
    [org] = await db.insert(organizations).values({ name: 'ktayl Group', ownerId: user.id }).returning();
    await db
      .insert(roleAssignments)
      .values({ userId: user.id, scopeType: 'entity', scopeId: org.id, role: 'entity_admin' });
    [hq] = await db
      .insert(legalEntities)
      .values({ organizationId: org.id, name: 'HQ', isGroupEntity: true, lei: 'LEI-HQ', country: 'FR' })
      .returning();
    // two branches, children of HQ
    await db.insert(legalEntities).values([
      { organizationId: org.id, name: 'Branch-FR', parentEntityId: hq.id, country: 'FR' },
      { organizationId: org.id, name: 'Branch-DE', parentEntityId: hq.id, country: 'DE' },
    ]);
    scope = await resolveEntityScope({ userId: user.id, organizationId: org.id, platformAdmin: false });
  });

  it('fans HQ master out to both branches as linked intra_group rows, idempotently', async () => {
    const master: any = await confirmProposal({
      organizationId: org.id,
      userId: user.id,
      trigger: 'new',
      proposal: {
        legalEntityName: 'HQ',
        businessFunctionName: 'Workplace IT',
        ictServiceName: 'Microsoft 365',
        arrangementType: 'external',
        providerName: 'Microsoft',
      },
    });

    const res = await fanOutIntraGroupProvision(deps, {
      organizationId: org.id,
      masterArrangementId: master.id,
      userId: user.id,
    });
    expect(res.created).toHaveLength(2);
    expect(res.skipped).toHaveLength(0);

    // each new row: intra_group, linked to the master, HQ group provider, sharing the master's service
    const rows = await db.select().from(arrangements).where(eq(arrangements.masterArrangementId, master.id));
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.arrangementType).toBe('intra_group');
      expect(r.ictServiceId).toBe(master.ictServiceId);
      const [node] = await db.select().from(providerNodes).where(eq(providerNodes.id, r.providerId));
      expect(node.legalEntityId).toBe(hq.id); // HQ group provider
    }

    // idempotent: re-run creates nothing, skips both
    const again = await fanOutIntraGroupProvision(deps, {
      organizationId: org.id,
      masterArrangementId: master.id,
      userId: user.id,
    });
    expect(again.created).toHaveLength(0);
    expect(again.skipped).toHaveLength(2);

    // the register now shows the B_02.03 links
    const register: any = await runWithEntityScope(scope, () => buildRegister(org.id));
    expect(register.templates.links).toHaveLength(2);
    expect(register.templates.links.every((l: any) => l.masterReference === master.id)).toBe(true);

    // RTV-119: the HQ→Microsoft chain edge was derived during fan-out (idempotent → exactly one).
    const [hqNode] = await db
      .select()
      .from(providerNodes)
      .where(eq(providerNodes.legalEntityId, hq.id));
    const edges = await db
      .select()
      .from(providerDependencies)
      .where(eq(providerDependencies.parentNodeId, hqNode.id));
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: 'extracted', confirmed: true });
    const [vendorNode] = await db
      .select()
      .from(providerNodes)
      .where(eq(providerNodes.id, edges[0].childNodeId));
    expect(vendorNode.displayName).toBe('Microsoft');

    // the derived edge is in the CONFIRMED set concentration consumes → the chain rolls up for analysis.
    const confirmed = await providerGraphRepository.loadConfirmedEdges(org.id);
    expect(confirmed.some((e: any) => e.parent?.name === 'HQ' && e.child?.name === 'Microsoft')).toBe(true);
    // concentration analysis runs over the enriched graph without error.
    await runWithEntityScope(scope, () => analyzeOrganization(org.id));

    // RTV-120: the per-entity register slices to one entity's own facts; the group view is the superset.
    const hqReg: any = await runWithEntityScope(scope, () => buildRegister(org.id, { legalEntityId: hq.id }));
    expect(hqReg.templates.B_02.length).toBeGreaterThan(0);
    expect(hqReg.templates.B_02.every((r: any) => r.entityLei === 'LEI-HQ')).toBe(true);
    const groupReg: any = await runWithEntityScope(scope, () => buildRegister(org.id));
    expect(groupReg.templates.B_02.length).toBeGreaterThan(hqReg.templates.B_02.length);
  });
});

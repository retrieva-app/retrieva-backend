/**
 * RTV-116 — intra-group ICT provision, L2 on real Postgres. Proves the real write path (the boundary the
 * unit tests mock): confirmProposal with `arrangement_type='intra_group'` resolves HQ (a group legal
 * entity) to a deduped group provider node (`legal_entity_id` set), persists the arrangement, the
 * register projection flags it `_isIntraGroup`, a second branch reuses the same HQ node, and the
 * ADR-0007 guard rejects a non-group provider.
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
  arrangements,
} from '../../db/schema/index.js';
import { confirmProposal } from '../../services/intake/arrangementIntakeService.js';
import { buildRegister } from '../../services/registerProjectionService.js';
import { resolveEntityScope } from '../../services/security/entityScope.js';
import { runWithEntityScope } from '../../db/entityContext.js';

let db: any;
let org: any;
let user: any;
let hq: any;
let scope: any;

const intakeIntraGroup = (branchName: string, providerLegalEntityId: string) =>
  confirmProposal({
    organizationId: org.id,
    userId: user.id,
    trigger: 'new',
    proposal: {
      legalEntityName: branchName,
      businessFunctionName: 'Claims ops',
      ictServiceName: 'Microsoft 365',
      arrangementType: 'intra_group',
      providerLegalEntityId,
    },
  }) as Promise<any>;

describe('RTV-116 — intra-group arrangement (real pg)', () => {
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
    scope = await resolveEntityScope({ userId: user.id, organizationId: org.id, platformAdmin: false });
  });

  it('persists an intra_group arrangement with a deduped HQ group provider + register flag', async () => {
    const a1 = await intakeIntraGroup('Branch-FR', hq.id);
    expect(a1.arrangementType).toBe('intra_group');

    const [node] = await db.select().from(providerNodes).where(eq(providerNodes.id, a1.providerId));
    expect(node.legalEntityId).toBe(hq.id); // group provider marker (ADR-0007)
    expect(node.displayName).toBe('HQ');

    // a second branch provisioned from the same HQ reuses the SAME provider node (dedup)
    const a2 = await intakeIntraGroup('Branch-DE', hq.id);
    expect(a2.providerId).toBe(a1.providerId);

    // the Register of Information flags the arrangements intra-group (B_03 = b02.filter(_isIntraGroup))
    const register: any = await runWithEntityScope(scope, () => buildRegister(org.id));
    expect(register.templates.B_03.length).toBeGreaterThanOrEqual(2);
    expect(register.templates.B_03.every((r: any) => r._isIntraGroup === true)).toBe(true);
  });

  it('register projects B_02.03 links + entities-making-use + flags an unlinked intra_group gap (RTV-118)', async () => {
    // HQ's master external arrangement for M365, then a branch's (initially unlinked) intra_group use.
    const master = await confirmProposal({
      organizationId: org.id,
      userId: user.id,
      trigger: 'new',
      proposal: {
        legalEntityName: 'HQ',
        businessFunctionName: 'IT ops',
        ictServiceName: 'Microsoft 365',
        arrangementType: 'external',
        providerName: 'Microsoft',
      },
    });
    const branch = await intakeIntraGroup('Branch-FR', hq.id);

    // Before linking: the register flags the unlinked intra_group arrangement + lists both entities.
    let register: any = await runWithEntityScope(scope, () => buildRegister(org.id));
    expect(register.templates.links).toHaveLength(0);
    expect(register.templates.entities_making_use.length).toBeGreaterThanOrEqual(2); // HQ + Branch-FR use M365
    expect(
      register.gaps.some((g: any) => g.ref === branch.id && /no master link/i.test(String(g.reason)))
    ).toBe(true);

    // Link the branch use to HQ's master, then the B_02.03 link appears + the gap clears.
    await db
      .update(arrangements)
      .set({ masterArrangementId: master.id })
      .where(eq(arrangements.id, branch.id));
    register = await runWithEntityScope(scope, () => buildRegister(org.id));
    expect(register.templates.links).toHaveLength(1);
    expect(register.templates.links[0]).toMatchObject({
      reference: branch.id,
      masterReference: master.id,
      linkType: 'intra_group_reprovision',
    });
    expect(register.gaps.some((g: any) => g.ref === branch.id && /no master link/i.test(String(g.reason)))).toBe(
      false
    );
  });

  it('the ADR-0007 guard rejects an intra_group arrangement whose provider is NOT a group entity', async () => {
    const [notGroup] = await db
      .insert(legalEntities)
      .values({ organizationId: org.id, name: 'Branch-ES', isGroupEntity: false })
      .returning();
    await expect(intakeIntraGroup('Branch-IT', notGroup.id)).rejects.toThrowError(/not a group entity/i);
  });
});

#!/usr/bin/env node
/**
 * seedDemoTeam.ts — provision a fresh DORA **demo org + the full 8-persona team** (with their real
 * domain roles) for the end-to-end demo video. Idempotent / re-runnable.
 *
 * It bypasses the email-invite flow (raw invite tokens are never exposed by the API — only the hash is
 * stored) by writing `organization_members` + `role_assignments` DIRECTLY, the same pattern as
 * `backfillEntityAdmin.ts`. So no invite tokens, no email, no manual steps.
 *
 * Run inside the backend container (has deps + DATABASE_URL):
 *   docker cp scripts/seedDemoTeam.ts retrieva-app-backend-1:/app/scripts/ && \
 *   docker exec retrieva-app-backend-1 node --import tsx scripts/seedDemoTeam.ts
 *
 * Every persona shares one password: DEMO_PASSWORD (default DoraDemo123!) — used by the Playwright demo.
 */
import { eq } from 'drizzle-orm';
import { getDb, disconnectPg } from '../config/db.js';
import { users, organizationMembers, roleAssignments, legalEntities } from '../db/schema/index.js';
import { authService } from '../services/AuthService.js';
import { organizationService } from '../services/OrganizationService.js';

const PW = process.env.DEMO_PASSWORD || 'DoraDemo123!';
const ORG = process.env.DEMO_ORG || 'DORA Corp (demo)';

// The DORA team. orgRole = org-tier membership (org_admin|analyst|viewer); domain = the real DORA
// domain role_assignment that drives RBAC + separation-of-duties.
const TEAM = [
  { name: 'Alice Admin', email: 'alice.admin@dora-demo.test', orgRole: 'org_admin', domain: 'entity_admin' },
  { name: 'Pedro Procurement', email: 'pedro.proc@dora-demo.test', orgRole: 'analyst', domain: 'procurement' },
  { name: 'Anna Analyst', email: 'anna.analyst@dora-demo.test', orgRole: 'analyst', domain: 'analyst' },
  { name: 'Raj RiskOfficer', email: 'raj.risk@dora-demo.test', orgRole: 'analyst', domain: 'ict_risk_officer' },
  { name: 'Lena Legal', email: 'lena.legal@dora-demo.test', orgRole: 'analyst', domain: 'legal' },
  { name: 'Sam Security', email: 'sam.sec@dora-demo.test', orgRole: 'analyst', domain: 'security_officer' },
  { name: 'Dana DPO', email: 'dana.dpo@dora-demo.test', orgRole: 'analyst', domain: 'dpo' },
  { name: 'Ozan Auditor', email: 'ozan.audit@dora-demo.test', orgRole: 'viewer', domain: 'auditor' },
] as const; // literal types so orgRole/domain match the enum columns under strict tsc

async function ensureUser(db: any, name: string, email: string): Promise<string> {
  const lower = email.toLowerCase();
  const found = await db.select({ id: users.id }).from(users).where(eq(users.email, lower));
  if (found.length) return found[0].id;
  const { user } = await authService.register({ email: lower, password: PW, name });
  return user.id;
}

async function run() {
  const db = getDb();

  // 1) users (idempotent)
  const ids: Record<string, string> = {};
  for (const m of TEAM) ids[m.email] = await ensureUser(db, m.name, m.email);

  // 2) org — created by the admin (→ org_admin member + entity_admin role). Idempotent: on re-run the
  //    admin "already belongs", so resolve the existing org from their membership.
  const adminId = ids[TEAM[0].email];
  let orgId: string;
  try {
    // createOrganization returns { org, billingFields } — destructure the org row.
    const { org } = await organizationService.createOrganization(adminId, {
      name: ORG, industry: 'banking', country: 'IE',
    });
    orgId = org.id;
  } catch {
    const mem = await db
      .select({ organizationId: organizationMembers.organizationId })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, adminId));
    if (!mem.length) throw new Error('admin has no org and createOrganization failed');
    orgId = mem[0].organizationId;
  }

  // 2b) a legal entity (required by the arrangement intake + Register of Information flows).
  const existingLe = await db
    .select({ id: legalEntities.id })
    .from(legalEntities)
    .where(eq(legalEntities.organizationId, orgId));
  if (!existingLe.length) {
    await db.insert(legalEntities).values({
      organizationId: orgId,
      name: 'DORA Corp — EU (Ireland)',
      country: 'IE',
      lei: '5493001KJTIIGC8Y1R12',
    });
  }

  // 3) members + domain role_assignments for everyone (idempotent — unique constraints + onConflict).
  for (const m of TEAM) {
    const uid = ids[m.email];
    await db
      .insert(organizationMembers)
      .values({
        organizationId: orgId,
        userId: uid,
        email: m.email.toLowerCase(),
        role: m.orgRole,
        status: 'active',
        joinedAt: new Date(),
      })
      .onConflictDoNothing();
    await db
      .insert(roleAssignments)
      .values({ userId: uid, scopeType: 'entity', scopeId: orgId, role: m.domain, status: 'active' })
      .onConflictDoNothing();
    // CRITICAL: set the user's CURRENT org (the invite-accept flow does this via userRepo.setOrganization;
    // our direct seed must too, else the API returns 400 "No organization context for this user").
    await db.update(users).set({ organizationId: orgId }).where(eq(users.id, uid));
  }

  console.log(`\n✅ Demo org "${ORG}"  (id ${orgId})`);
  console.log(`   password (all personas): ${PW}\n`);
  for (const m of TEAM) console.log(`   ${m.domain.padEnd(16)} ${m.email}`);
  console.log('');
  await disconnectPg();
}

run().catch((e) => {
  console.error('seedDemoTeam failed:', e);
  process.exit(1);
});

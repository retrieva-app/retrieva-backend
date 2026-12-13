#!/usr/bin/env node
/**
 * seedVendorRisk.ts — populate the Vendor Risk Register (/risk-register): a workspace + a completed
 * DORA assessment (mock gaps + overallRisk) per vendor. The frontend derives the risk score from
 * tier+functions+gaps (pure math, no LLM). Idempotent on (org, workspace name).
 *   docker cp scripts/seedVendorRisk.ts retrieva-app-backend-1:/app/scripts/ && \
 *   docker exec retrieva-app-backend-1 node --import tsx scripts/seedVendorRisk.ts
 */
import { eq, and, like } from 'drizzle-orm';

async function run() {
  const { getDb, disconnectPg } = await import('../config/db.js');
  const { organizations, users, workspaces, assessments } = await import('../db/schema/index.js');
  const db = getDb();

  const [org] = await db.select().from(organizations).where(like(organizations.name, 'DORA Corp%'));
  const [alice] = await db.select().from(users).where(eq(users.email, 'alice.admin@dora-demo.test'));
  const orgId = org.id;

  const vendors = [
    {
      name: 'Acme Cloud Services Ltd', tier: 'critical', service: 'Cloud services: IaaS',
      fns: ['core_banking', 'payment_processing'], overallRisk: 'High',
      gaps: [
        { article: 'Art. 28(3)', domain: 'Security Controls', requirement: 'MFA on all access', vendorCoverage: 'MFA on admin access only', gapLevel: 'partial', recommendation: 'Extend MFA to all user accounts' },
        { article: 'Art. 28(5)', domain: 'Incident Management', requirement: '24/7 incident response team', vendorCoverage: 'Not evidenced in contract', gapLevel: 'missing', recommendation: 'Add a 24/7 incident-response SLA' },
        { article: 'Art. 29', domain: 'Business Continuity', requirement: 'RTO ≤ 4h, RPO ≤ 1h', vendorCoverage: 'RTO 2h / RPO 30m (meets)', gapLevel: 'covered', recommendation: 'No action required' },
      ],
    },
    {
      name: 'Stripe Payments Europe', tier: 'important', service: 'Cloud services: SaaS',
      fns: ['payment_processing'], overallRisk: 'Medium',
      gaps: [
        { article: 'Art. 30(2)', domain: 'Contract', requirement: 'Documented exit plan', vendorCoverage: 'Partial — no formal exit plan', gapLevel: 'partial', recommendation: 'Formalise the exit strategy' },
        { article: 'Art. 28(7)', domain: 'Audit rights', requirement: 'Audit access granted', vendorCoverage: 'Granted in MSA', gapLevel: 'covered', recommendation: 'No action required' },
      ],
    },
  ];

  for (const v of vendors) {
    const existing = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.organizationId, orgId), eq(workspaces.name, v.name)));
    if (existing.length) { console.log('skip (exists):', v.name); continue; }

    const [ws] = await db
      .insert(workspaces)
      .values({
        name: v.name,
        userId: alice.id,
        organizationId: orgId,
        vendorTier: v.tier as 'critical' | 'important' | 'standard',
        serviceType: v.service,
        vendorFunctions: v.fns,
        vendorStatus: 'active',
        syncStatus: 'idle',
        description: `${v.name} — ICT third-party provider`,
      })
      .returning();

    await db.insert(assessments).values({
      workspaceId: ws.id,
      name: `DORA Assessment — ${v.name}`,
      vendorName: v.name,
      framework: 'DORA',
      status: 'complete',
      statusMessage: 'Analysis complete',
      documents: [],
      results: {
        gaps: v.gaps,
        overallRisk: v.overallRisk,
        summary: `DORA Art.28/29 gap analysis for ${v.name}.`,
        domainsAnalyzed: [...new Set(v.gaps.map((g) => g.domain))],
        generatedAt: new Date().toISOString(),
      },
      createdBy: alice.id,
    });
    console.log(`vendor ${ws.id} — ${v.name} (${v.overallRisk})`);
  }

  console.log('\n✓ vendor risk register seeded');
  await disconnectPg();
}

run().catch((e) => { console.error('seedVendorRisk failed:', e); process.exit(1); });

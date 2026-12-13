#!/usr/bin/env node
/**
 * seedDemoArrangements.ts — populate the demo org with LIVE data for the demo video:
 *   arrangements (confirmProposal, active) → assessment run (LIVE Anthropic/CrewAI gap analysis) →
 *   findings → approve one → risk. So the UI (arrangements, approvals, decision inbox, register,
 *   risk) shows real data.
 *
 *   docker cp scripts/seedDemoArrangements.ts retrieva-app-backend-1:/app/scripts/ && \
 *   docker exec retrieva-app-backend-1 node --import tsx scripts/seedDemoArrangements.ts
 */
import { eq, like } from 'drizzle-orm';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const { getDb, disconnectPg } = await import('../config/db.js');
  const { organizations, legalEntities, users } = await import('../db/schema/index.js');
  const { confirmProposal } = await import('../services/intake/arrangementIntakeService.js');
  const { startAssessmentRun, resumeAssessmentRun } = await import(
    '../services/orchestrator/assessmentOrchestrator.js'
  );
  const { findingRepository } = await import('../repositories/index.js');
  const { applyFindingDecision } = await import('../services/assessment/applyFindingDecision.js');
  const db = getDb();

  const [org] = await db.select().from(organizations).where(like(organizations.name, 'DORA Corp%'));
  if (!org) throw new Error('demo org not found — run seedDemoTeam.ts first');
  const orgId = org.id;
  const [le] = await db.select().from(legalEntities).where(eq(legalEntities.organizationId, orgId));
  const [analyst] = await db.select().from(users).where(eq(users.email, 'anna.analyst@dora-demo.test'));
  const [risk] = await db.select().from(users).where(eq(users.email, 'raj.risk@dora-demo.test'));
  console.log(`org=${orgId} le=${le?.name} analyst=${analyst?.id} risk=${risk?.id}`);

  const specs = [
    {
      legalEntityName: le.name,
      businessFunctionName: 'Core banking platform hosting',
      providerName: 'Acme Cloud Services Ltd',
      ictServiceName: 'Managed cloud hosting (IaaS)',
      criticality: 'critical',
      criticalOrImportant: true,
      arrangementType: 'external',
      dataClasses: ['pii', 'transaction-records'],
      dataResidency: 'EU (Dublin, Frankfurt)',
      subcontractors: [],
    },
    {
      legalEntityName: le.name,
      businessFunctionName: 'Card payment processing',
      providerName: 'Stripe Payments Europe',
      ictServiceName: 'Payment gateway',
      criticality: 'important',
      criticalOrImportant: true,
      arrangementType: 'external',
      dataClasses: ['pii', 'payment'],
      dataResidency: 'EU',
      subcontractors: [],
    },
  ];

  for (const s of specs) {
    const arr: any = await confirmProposal({
      organizationId: orgId,
      userId: null,
      proposal: s,
      sourceFileName: `${s.providerName} MSA (demo)`,
      trigger: 'existing',
    });
    console.log(`\narrangement ${arr.id} — ${s.providerName}`);

    const started: any = await startAssessmentRun({
      organizationId: orgId,
      arrangementId: arr.id,
      userId: analyst.id,
    });
    console.log(`  run ${started.run?.id} status=${started.run?.status} waiting=${started.waiting}`);
    if (started.waiting && started.run?.id) {
      const resumed: any = await resumeAssessmentRun({
        runId: started.run.id,
        organizationId: orgId,
        decision: { confirmed: true },
      });
      console.log(`  resumed status=${resumed.run?.status}`);
    }

    // findings come from the LIVE crew (async). Poll up to ~4 min.
    let findings: any[] = [];
    for (let i = 0; i < 24; i++) {
      const res: any = await findingRepository.listByArrangement(orgId, arr.id);
      findings = Array.isArray(res) ? res : res?.findings || [];
      if (findings.length) break;
      await sleep(10_000);
    }
    console.log(`  findings=${findings.length}`);

    const gap = findings.find(
      (f) => f.verdict && f.verdict !== 'compliant' && f.verdict !== 'not_applicable'
    );
    if (gap) {
      const res: any = await applyFindingDecision({
        organizationId: orgId,
        finding: gap,
        decision: 'approve',
        userId: risk.id,
      });
      console.log(`  approved finding ${gap.id} → risk ${res?.risk?.id || '(see risks)'}`);
    }
  }

  console.log('\n✓ demo arrangements + assessments + findings seeded');
  await disconnectPg();
}

run().catch((e) => {
  console.error('seedDemoArrangements failed:', e);
  process.exit(1);
});

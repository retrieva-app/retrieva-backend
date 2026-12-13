#!/usr/bin/env node
/**
 * seedRisk.ts — make a real RISK appear: attach evidence, flip 3 findings to non_compliant,
 * approve them (setDecision) and open risks via the real riskRepository.createFromFinding.
 *   docker cp scripts/seedRisk.ts retrieva-app-backend-1:/app/scripts/ && \
 *   docker exec retrieva-app-backend-1 node --import tsx scripts/seedRisk.ts
 */
import { eq, like, and } from 'drizzle-orm';

async function run() {
  const { getDb, disconnectPg } = await import('../config/db.js');
  const { organizations, users, findings, arrangements } = await import('../db/schema/index.js');
  const { findingRepository, riskRepository, evidenceRepository } = await import(
    '../repositories/index.js'
  );
  const db = getDb();

  const [org] = await db.select().from(organizations).where(like(organizations.name, 'DORA Corp%'));
  const [raj] = await db.select().from(users).where(eq(users.email, 'raj.risk@dora-demo.test'));
  const orgId = org.id;
  const [arr] = await db
    .select({ id: arrangements.id })
    .from(arrangements)
    .where(eq(arrangements.organizationId, orgId));
  console.log(`org=${orgId} arrangement=${arr.id}`);

  // evidence (realism — so findings look evidence-backed)
  const evs: [string, string, string][] = [
    ['Master Services Agreement', 'executed contract', 'master_service_agreement'],
    ['SOC 2 Type II Report', 'vendor attestation', 'soc2_report'],
  ];
  for (const [document, source, category] of evs) {
    await evidenceRepository
      .createDeduped({
        organizationId: orgId,
        scope: 'arrangement',
        arrangementId: arr.id,
        document,
        source,
        version: '2024',
        category,
        hash: `demo-${category}`,
        createdBy: raj.id,
      })
      .then(() => console.log('evidence:', document))
      .catch((e: any) => console.log('evidence skip:', e.message.split('\n')[0]));
  }

  const res: any = await findingRepository.listByArrangement(orgId, arr.id);
  const fs = Array.isArray(res) ? res : res?.findings || [];
  console.log(`findings available: ${fs.length}`);
  let made = 0;
  for (const f of fs.slice(0, 3)) {
    await db
      .update(findings)
      .set({
        verdict: 'non_compliant',
        rationale: 'Required DORA control not evidenced in the contract — gap identified.',
        updatedAt: new Date(),
      })
      .where(and(eq(findings.id, f.id), eq(findings.organizationId, orgId)));
    await findingRepository.setDecision(orgId, f.id, 'approved', {
      decidedBy: raj.id,
      reason: 'Approved — gap confirmed; opening remediation.',
    });
    const risk: any = await riskRepository.createFromFinding({
      organizationId: orgId,
      arrangementId: arr.id,
      findingId: f.id,
      controlId: f.controlId,
      libraryVersion: f.libraryVersion,
      sourceVerdict: 'non_compliant',
      title: `Gap: ${f.controlId}`,
      description: 'AI-assessed non-compliance — remediation required.',
      severity: made === 0 ? 'high' : 'medium',
      status: 'open',
      openedBy: raj.id,
      remediation: [],
    });
    made++;
    console.log(`risk ${risk?.id} ← finding ${f.id} (${f.controlId})`);
  }
  console.log(`\n✓ ${made} non_compliant findings approved → risks opened`);
  await disconnectPg();
}

run().catch((e) => { console.error('seedRisk failed:', e); process.exit(1); });

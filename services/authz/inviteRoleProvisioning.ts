// Shared invite role-provisioning — materialise the DORA domain `role_assignments` for a member who
// just joined an org. Called from BOTH join paths so they cannot drift:
//   • OrganizationService.acceptInvite        (an existing user accepts via /join)
//   • AuthService.register (inviteToken)       (a NEW user signs up via /register?token=…)
// Before this was extracted, only acceptInvite provisioned roles → a user created through the
// register-with-invite path joined the org with NO capability (`can()` reads role_assignments), so
// the maker-checker gate then returned 403 "not authorised to decide this gate". One source of truth
// here keeps the two paths identical.
import { roleAssignmentRepository } from '../../repositories/index.js';
import { recordAudit } from '../auditLogService.js';

// RTV-59 AC-2 — the base org-member role maps to a domain role on join (mirrors the RTV-52 backfill),
// so every new member gets a role_assignment without a manual DB write.
export const BASE_DOMAIN_ROLE: Record<string, string> = {
  org_admin: 'entity_admin',
  analyst: 'analyst',
  viewer: 'viewer',
};

/**
 * Grant the DORA domain role_assignments a freshly-joined member should hold: the base role mapped
 * from their org-member role, plus any elevated role the invite carried (`invitedDomainRole`).
 * Idempotent (assign upserts on the unique (user, scope, role)) + audited. Returns the roles granted.
 *
 * PERIMETER: when the invite carried an `invitedLegalEntityId`, EVERY role is written at
 * `legal_entity` scope (scopeId = that entity) → the member is isolated to it (mirrors the
 * post-join roleProvisioningService perimeter). When null, roles land at the org `entity` scope
 * (sees all entities) — the unchanged default (mirrors org-create + acceptInvite).
 */
export async function provisionInviteRoles(opts: {
  userId: string;
  orgId: string;
  memberRole: string;
  invitedDomainRole?: string | null;
  invitedLegalEntityId?: string | null;
  via: string;
  roleAssignmentRepo?: any;
}): Promise<string[]> {
  const repo = opts.roleAssignmentRepo || roleAssignmentRepository;
  const scopeType = opts.invitedLegalEntityId ? ('legal_entity' as const) : ('entity' as const);
  const scopeId = opts.invitedLegalEntityId || opts.orgId;
  const roles = [...new Set(
    [BASE_DOMAIN_ROLE[opts.memberRole], opts.invitedDomainRole].filter(
      (r): r is string => Boolean(r)
    )
  )];
  for (const role of roles) {
    await repo.assign({ userId: opts.userId, scopeType, scopeId, role });
    await recordAudit({
      organizationId: opts.orgId,
      actor: opts.userId,
      action: 'role.assign',
      targetType: 'user',
      targetId: opts.userId,
      metadata: { role, scopeType, scopeId, via: opts.via },
    });
  }
  return roles;
}

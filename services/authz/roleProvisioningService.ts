/**
 * Role provisioning (RTV-59) — the WRITE side of authorization that RTV-52 left as a backfill-only
 * concern. An org admin (`user:manage`) grants/revokes a domain role to a member IN THEIR ENTITY
 * SCOPE (org = legal entity, v1). This is what makes the specialised checker/legal/DPO roles
 * assignable, so the capability-gated sensitive endpoints (RTV-55 / #347) can be enforced without
 * locking anyone out.
 *
 * @module services/authz/roleProvisioningService
 */
import {
  roleAssignmentRepository,
  userRepository,
  legalEntityRepository,
} from '../../repositories/index.js';
import { recordAudit } from '../auditLogService.js';
import { AppError } from '../../utils/index.js';
import logger from '../../config/logger.js';
import type { RoleAssignmentRow } from '../../db/schema/index.js';

/**
 * Roles assignable through this staff endpoint. Deliberately EXCLUDES `group_*` (no groups table
 * yet — RTV-35/36) and the external `vendor_contact` (token-based, never a staff grant). Default-deny
 * on anything else.
 */
export const ASSIGNABLE_ROLES = [
  'entity_admin',
  'analyst',
  'procurement',
  'ict_risk_officer',
  'legal',
  'security_officer',
  'dpo',
  'business_owner',
  'auditor',
  'viewer',
] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

function assertAssignable(role: string): asserts role is AssignableRole {
  if (!ASSIGNABLE_ROLES.includes(role as AssignableRole)) {
    throw new AppError(`Role '${role}' is not assignable via this endpoint`, 400);
  }
}

/** The target must be a member of the acting admin's org — you can only manage your own entity. */
async function requireMember(organizationId: string, targetUserId: string) {
  const target = await userRepository.findById(targetUserId);
  if (!target) throw new AppError('User not found', 404);
  if (String(target.organizationId) !== String(organizationId)) {
    throw new AppError('User is not a member of this organization', 403);
  }
  return target;
}

type LegalEntityLite = { id: string; name: string };

/**
 * Resolve the scope for an assignment from the optional PERIMETER choice:
 *  - no legalEntityId → org/group-wide scope (`entity` + organizationId) — sees all entities.
 *  - a legalEntityId  → single-entity scope (`legal_entity` + the id) — local isolation.
 * A supplied legalEntityId MUST belong to this org, else 404 (prevents cross-tenant scoping).
 */
async function resolveScope(organizationId: string, legalEntityId?: string) {
  if (!legalEntityId) {
    return { scopeType: 'entity' as const, scopeId: organizationId };
  }
  const entities = (await legalEntityRepository.listByOrg(organizationId)) as LegalEntityLite[];
  if (!entities.some((e) => String(e.id) === String(legalEntityId))) {
    throw new AppError('Legal entity not found in this organization', 404);
  }
  return { scopeType: 'legal_entity' as const, scopeId: legalEntityId };
}

/**
 * A user's active domain roles visible in this org — both the org/group-wide (`entity`) assignments
 * and the per-`legal_entity` ones whose scope is one of the org's legal entities. Each row is enriched
 * with a resolved `legalEntityName` (null for org scope) so the UI can show the perimeter.
 */
export async function listRoles(organizationId: string, targetUserId: string) {
  await requireMember(organizationId, targetUserId);
  const rows = (await roleAssignmentRepository.findByUser(targetUserId)) as RoleAssignmentRow[];
  const entities = (await legalEntityRepository.listByOrg(organizationId)) as LegalEntityLite[];
  const nameById = new Map(entities.map((e) => [String(e.id), e.name]));

  return rows
    .filter(
      (r) =>
        (r.scopeType === 'entity' && String(r.scopeId) === String(organizationId)) ||
        (r.scopeType === 'legal_entity' && nameById.has(String(r.scopeId)))
    )
    .map((r) => ({
      ...r,
      legalEntityName:
        r.scopeType === 'legal_entity' ? (nameById.get(String(r.scopeId)) ?? null) : null,
    }));
}

/** Grant a domain role (idempotent). Scoped to the whole org or one legal entity. Audited. */
export async function assignRole(
  organizationId: string,
  actorId: string,
  targetUserId: string,
  grant: { role: string; legalEntityId?: string }
) {
  const { role, legalEntityId } = grant;
  assertAssignable(role);
  await requireMember(organizationId, targetUserId);
  const { scopeType, scopeId } = await resolveScope(organizationId, legalEntityId);

  const [assignment] = await roleAssignmentRepository.assign({
    userId: targetUserId,
    scopeType,
    scopeId,
    role: role as AssignableRole,
  });

  await recordAudit({
    organizationId,
    actor: actorId,
    action: 'role.assign',
    targetType: 'user',
    targetId: targetUserId,
    metadata: { role, scopeType, scopeId, idempotentNoop: !assignment },
  });
  logger.info('role assigned', {
    service: 'role-provisioning',
    organizationId,
    targetUserId,
    role,
    scopeType,
    scopeId,
  });

  return assignment ?? null; // null when the assignment already existed (onConflictDoNothing)
}

/** Soft-revoke a domain role at the matching scope (org-wide or one legal entity). Audited. */
export async function revokeRole(
  organizationId: string,
  actorId: string,
  targetUserId: string,
  grant: { role: string; legalEntityId?: string }
) {
  const { role, legalEntityId } = grant;
  assertAssignable(role);
  await requireMember(organizationId, targetUserId);
  const { scopeType, scopeId } = await resolveScope(organizationId, legalEntityId);

  await roleAssignmentRepository.revoke({
    userId: targetUserId,
    scopeType,
    scopeId,
    role: role as AssignableRole,
  });

  await recordAudit({
    organizationId,
    actor: actorId,
    action: 'role.revoke',
    targetType: 'user',
    targetId: targetUserId,
    metadata: { role, scopeType, scopeId },
  });
  logger.info('role revoked', {
    service: 'role-provisioning',
    organizationId,
    targetUserId,
    role,
    scopeType,
    scopeId,
  });
}

export const roleProvisioningService = { ASSIGNABLE_ROLES, listRoles, assignRole, revokeRole };

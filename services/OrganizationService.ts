 
import { AppError } from '../utils/index.js';
import { safeDecrypt } from '../utils/security/fieldEncryption.js';
import { organizationRepository } from '../repositories/index.js';
import { organizationMemberRepository } from '../repositories/index.js';
import { userRepository } from '../repositories/index.js';
import { roleAssignmentRepository } from '../repositories/index.js';
import { legalEntityRepository } from '../repositories/index.js';
import { emailService } from './emailService.js';
import { setupOrgBilling } from './stripeService.js';
import { recordAudit } from './auditLogService.js';
import { ASSIGNABLE_ROLES } from './authz/roleProvisioningService.js';
import { provisionInviteRoles } from './authz/inviteRoleProvisioning.js';
import logger from '../config/logger.js';

// The creator of an org IS its accountable owner → gets the top-authority domain role so they can
// immediately manage the team (user:manage). Mirrors the org_admin → entity_admin base mapping.
const OWNER_DOMAIN_ROLE = 'entity_admin';

const VALID_ROLES = ['org_admin', 'analyst', 'viewer'];
const TRIAL_DAYS = 20;

// A member's domain role plus its PERIMETER: 'entity' = org/group-wide (all entities),
// 'legal_entity' = isolated to one legal entity (name resolved for display).
interface DomainRoleView {
  role: string;
  scopeType: 'entity' | 'legal_entity';
  scopeId: string;
  legalEntityName: string | null;
}

class OrganizationService {
  organizationRepo: any;
  memberRepo: any;
  userRepo: any;
  roleAssignmentRepo: any;
  legalEntityRepo: any;
  emailService: any;
  setupOrgBilling: any;
  logger: any;

  constructor(deps: Record<string, any> = {}) {
    this.organizationRepo = deps.organizationRepo || organizationRepository;
    this.memberRepo = deps.memberRepo || organizationMemberRepository;
    this.userRepo = deps.userRepo || userRepository;
    this.roleAssignmentRepo = deps.roleAssignmentRepo || roleAssignmentRepository;
    this.legalEntityRepo = deps.legalEntityRepo || legalEntityRepository;
    this.emailService = deps.emailService || emailService;
    this.setupOrgBilling = deps.setupOrgBilling || setupOrgBilling;
    this.logger = deps.logger || logger;
  }

  async createOrganization(userId: string, { name, industry, country }: any) {
    if (!name?.trim()) throw new AppError('Organization name is required', 400);

    const existing = await this.memberRepo.findActiveByUserId(userId);
    if (existing) throw new AppError('You already belong to an organization', 409);

    const org = await this.organizationRepo.create({
      name: name.trim(),
      industry: industry || 'other',
      country: country?.trim() || '',
      ownerId: userId,
    });

    const user = await this.userRepo.findById(userId);

    await this.memberRepo.create({
      organizationId: org.id,
      userId,
      email: user.email,
      role: 'org_admin',
      status: 'active',
      joinedAt: new Date(),
    });

    await this.userRepo.updateById(userId, { organizationId: org.id });

    // Grant the creator the entity_admin domain role in their own entity scope. Without this,
    // can('user:manage') is default-denied and the owner cannot invite/assign roles or run any
    // capability-gated action in their fresh org (the 403-on-day-one bug). Idempotent + audited.
    await this.roleAssignmentRepo.assign({
      userId,
      scopeType: 'entity',
      scopeId: org.id,
      role: OWNER_DOMAIN_ROLE,
    });
    await recordAudit({
      organizationId: org.id,
      actor: userId,
      action: 'role.assign',
      targetType: 'user',
      targetId: userId,
      metadata: { role: OWNER_DOMAIN_ROLE, scopeType: 'entity', via: 'org-create' },
    });

    // Provision Stripe billing — failure must never block org creation
    let billingFields: Record<string, any> = {
      plan: 'starter',
      planStatus: 'trialing',
      trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000),
    };
    try {
      const billing = await this.setupOrgBilling(org.id, user.email, org.name);
      billingFields = {
        stripeCustomerId: billing.customerId,
        stripeSubscriptionId: billing.subscriptionId,
        plan: 'starter',
        planStatus: 'trialing',
        trialEndsAt: billing.trialEndsAt,
      };
    } catch (err) {
      this.logger.error('Stripe billing provisioning failed — using local fallback', {
        service: 'organization',
        orgId: org.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    await this.organizationRepo.updateById(org.id, billingFields);

    this.logger.info('Organization created', {
      service: 'organization',
      orgId: org.id,
      userId,
    });

    return { org, billingFields };
  }

  async getMyOrganization(userId: string) {
    const membership = await this.memberRepo.findActiveByUserId(userId);
    if (!membership) return { organization: null, role: null };

    const org = await this.organizationRepo.findById(membership.organizationId);
    if (!org) return { organization: null, role: null };

    return { organization: org, role: membership.role };
  }

  async getInviteInfo(token: string) {
    if (!token) throw new AppError('Token is required', 400);

    const member = await this.memberRepo.findByToken(token);
    if (!member) throw new AppError('Invalid or expired invite link', 404);

    const org = await this.organizationRepo.findById(member.organizationId);
    if (!org) throw new AppError('Organization not found', 404);

    let inviterName = null;
    if (member.invitedBy) {
      const inviter = await this.userRepo.findById(member.invitedBy);
      if (inviter) {
        inviterName = safeDecrypt(inviter.name) || inviter.email;
      }
    }

    return {
      organizationName: org.name,
      inviterName,
      role: member.role,
      email: member.email,
    };
  }

  assertValidInvite(email: any, role: any, domainRole: any) {
    if (!email) throw new AppError('Email is required', 400);
    if (!VALID_ROLES.includes(role)) throw new AppError('Invalid role', 400);
    if (domainRole && !ASSIGNABLE_ROLES.includes(domainRole)) {
      throw new AppError(`Invalid domain role '${domainRole}'`, 400);
    }
  }

  // A supplied invite perimeter must be one of the org's own legal entities (prevents cross-tenant
  // scoping). No-op when null (org/group-wide). Mirrors roleProvisioningService.resolveScope.
  async assertLegalEntityInOrg(orgId: string, legalEntityId: string | null) {
    if (!legalEntityId) return;
    const entities = await this.legalEntityRepo.listByOrg(orgId);
    if (!entities.some((e: any) => String(e.id) === String(legalEntityId))) {
      throw new AppError('Legal entity not found in this organization', 404);
    }
  }

  // Send the invitation email (best-effort — a mail failure never fails the invite). Resolves the
  // inviter's display name + org name here so inviteMember stays within the complexity budget.
  async sendInviteEmail(
    orgId: string,
    inviterId: string,
    { email, role, rawToken }: { email: string; role: string; rawToken: string }
  ) {
    const org = await this.organizationRepo.findById(orgId);
    const inviter = await this.userRepo.findById(inviterId);
    const inviterName = safeDecrypt(inviter?.name) || inviter?.email || 'A team member';

    this.emailService
      .sendOrganizationInvitation({
        toEmail: email,
        inviterName,
        organizationName: org.name,
        role,
        inviteToken: rawToken,
      })
      .catch((err: any) => {
        this.logger.warn('Failed to send org invitation email', {
          service: 'organization',
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }

  async inviteMember(
    inviterId: string,
    { email, role = 'analyst', domainRole = null, legalEntityId = null }: any
  ) {
    this.assertValidInvite(email, role, domainRole);

    const callerMembership = await this.memberRepo.findActiveByUserId(inviterId);
    if (!callerMembership) throw new AppError('You do not belong to an organization', 403);
    if (callerMembership.role !== 'org_admin') {
      throw new AppError('Only org admins can invite members', 403);
    }

    const orgId = callerMembership.organizationId;

    const existingActive = await this.memberRepo.findActiveByOrgAndEmail(orgId, email);
    if (existingActive) {
      throw new AppError('This user is already an active member', 409);
    }

    // PERIMETER at invite time — a supplied legal entity MUST belong to this org (same guard as
    // roleProvisioningService.resolveScope), else 404. Stored on the pending row so every role
    // provisioned on accept/register is narrowed to that entity. Null = org/group-wide.
    await this.assertLegalEntityInOrg(orgId, legalEntityId);

    const { member, rawToken } = await this.memberRepo.createInvite({
      organizationId: orgId,
      email,
      role,
      invitedBy: inviterId,
      invitedDomainRole: domainRole,
      invitedLegalEntityId: legalEntityId,
    });

    await this.sendInviteEmail(orgId, inviterId, { email, role, rawToken });

    // Mark checklist item — fire and forget, non-critical. updateOnboarding merges the
    // JSONB checklist idempotently, so no "only if false" guard is needed.
    this.userRepo
      .updateOnboarding(inviterId, { checklist: { memberInvited: true } })
      .catch(() => {});

    this.logger.info('Org invite sent', {
      service: 'organization',
      orgId,
      email,
      role,
      inviterId,
    });

    return member;
  }

  async acceptInvite(userId: string, token: string) {
    if (!token) throw new AppError('Token is required', 400);

    const member = await this.memberRepo.findByToken(token);
    if (!member) throw new AppError('Invalid or expired invite token', 404);

    const user = await this.userRepo.findById(userId);
    if (!user) throw new AppError('User not found', 404);

    if (member.email !== user.email.toLowerCase()) {
      throw new AppError('This invite was sent to a different email address', 403);
    }

    const existingMembership = await this.memberRepo.findActiveByUserId(userId);
    if (existingMembership) {
      throw new AppError('You already belong to an organization', 409);
    }

    await this.memberRepo.activate(member.id, userId);
    await this.userRepo.updateById(userId, { organizationId: member.organizationId });

    // RTV-59 AC-2 — materialise the member's domain role_assignments (base role + any elevated role
    // the invite carried). Shared helper: the register-with-invite path uses the exact same logic.
    const rolesToGrant = await provisionInviteRoles({
      userId,
      orgId: member.organizationId,
      memberRole: member.role,
      invitedDomainRole: member.invitedDomainRole,
      invitedLegalEntityId: member.invitedLegalEntityId,
      via: 'invite-accept',
      roleAssignmentRepo: this.roleAssignmentRepo,
    });

    this.logger.info('Org invite accepted', {
      service: 'organization',
      orgId: member.organizationId,
      userId,
      rolesGranted: rolesToGrant,
    });
  }

  async getMembers(userId: string) {
    const callerMembership = await this.memberRepo.findActiveByUserId(userId);
    if (!callerMembership) throw new AppError('You do not belong to an organization', 403);

    const orgId = callerMembership.organizationId;
    const members = await this.memberRepo.findByOrganizationWithUser(orgId);

    // Attach each member's ACTIVE domain roles so the Team UI can show + manage them (the org-member
    // `role` is only the coarse access tier; the DORA workflow role lives in role_assignments). Each
    // role carries its PERIMETER: org/group-wide (scopeType 'entity') OR scoped to one legal entity
    // (scopeType 'legal_entity', enriched with the entity name). Pending invitees have none yet.
    const [orgAssignments, entitiesRaw] = await Promise.all([
      this.roleAssignmentRepo.findByScope('entity', orgId),
      this.legalEntityRepo.listByOrg(orgId),
    ]);
    const entities = entitiesRaw ?? [];
    const entityNameById = new Map<string, string>(
      entities.map((e: any) => [String(e.id), e.name])
    );
    // legal_entity assignments scoped to any of this org's legal entities.
    const entityAssignments = (
      await Promise.all(
        entities.map((e: any) => this.roleAssignmentRepo.findByScope('legal_entity', String(e.id)))
      )
    ).flat();

    const rolesByUser = new Map<string, DomainRoleView[]>();
    for (const a of [...orgAssignments, ...entityAssignments]) {
      const key = String(a.userId);
      const list = rolesByUser.get(key) ?? [];
      list.push({
        role: a.role,
        scopeType: a.scopeType,
        scopeId: String(a.scopeId),
        legalEntityName:
          a.scopeType === 'legal_entity' ? (entityNameById.get(String(a.scopeId)) ?? null) : null,
      });
      rolesByUser.set(key, list);
    }

    return members.map((m: any) => ({
      ...m,
      domainRoles: m.userId ? (rolesByUser.get(String(m.userId)) ?? []) : [],
    }));
  }

  async removeMember(userId: string, memberId: string) {
    const callerMembership = await this.memberRepo.findActiveByUserId(userId);
    if (!callerMembership || callerMembership.role !== 'org_admin') {
      throw new AppError('Only org admins can remove members', 403);
    }

    const target = await this.memberRepo.findById(memberId);
    if (
      !target ||
      target.organizationId.toString() !== callerMembership.organizationId.toString()
    ) {
      throw new AppError('Member not found', 404);
    }

    if (target.userId && String(target.userId) === userId) {
      const adminCount = await this.memberRepo.countAdmins(callerMembership.organizationId);
      if (adminCount <= 1) {
        throw new AppError('Cannot remove the only org admin', 400);
      }
    }

    await this.memberRepo.revokeMembership(memberId);

    this.logger.info('Org member removed', {
      service: 'organization',
      memberId,
      removedBy: userId,
    });
  }
}

export const organizationService = new OrganizationService();
export { OrganizationService };

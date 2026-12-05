/**
 * Intra-group ICT provision — provider resolution + the write-time invariant (ADR-0007, RTV-116).
 *
 * A provider node is an INTRA-GROUP (group-entity) provider iff it back-references a group legal entity
 * (`provider_nodes.legal_entity_id` set). HQ-provides-to-branch is modelled as an `intra_group`
 * arrangement whose provider is HQ's group provider node; HQ's own purchase stays `external`.
 */
import { AppError } from '../../utils/index.js';

interface ProviderNodeLike {
  legalEntityId?: string | null;
}

interface LegalEntityLike {
  id: string;
  name: string;
  lei?: string | null;
  isGroupEntity?: boolean | null;
}

export interface ResolveGroupProviderDeps {
  legalEntityRepo: {
    findByIdScoped: (organizationId: string, id: string) => Promise<LegalEntityLike | null>;
  };
  providerGraphRepo: {
    findOrCreateGroupProviderNode: (
      organizationId: string,
      args: { legalEntityId: string; name: string; lei?: string | null }
    ) => Promise<unknown>;
  };
}

/** A provider node is a group (intra-group) provider iff it back-references a group legal entity. */
export function isGroupProviderNode(node: ProviderNodeLike | null | undefined): boolean {
  return Boolean(node?.legalEntityId);
}

/**
 * The ADR-0007 invariant, enforced before an arrangement is persisted:
 *   - `intra_group` ⟹ the provider MUST be a group provider;
 *   - `external`    ⟹ the provider MUST NOT be a group provider.
 * Throws `AppError(…, 400)` on violation.
 */
export function assertArrangementProviderValid(
  arrangementType: string,
  providerNode: ProviderNodeLike | null | undefined
): void {
  const group = isGroupProviderNode(providerNode);
  if (arrangementType === 'intra_group' && !group) {
    throw new AppError(
      'An intra-group arrangement requires a group entity (e.g. HQ) as its provider',
      400
    );
  }
  if (arrangementType === 'external' && group) {
    throw new AppError(
      'An external arrangement cannot use a group entity as its provider; use arrangement_type "intra_group"',
      400
    );
  }
}

/**
 * Resolve the provider node for an intra-group arrangement. The named provider legal entity must exist
 * in the org, be `is_group_entity`, and not be the consuming entity itself; its group provider node is
 * found-or-created (deduped per org by legal entity). Returns the provider node.
 */
export async function resolveGroupProviderNode(
  deps: ResolveGroupProviderDeps,
  {
    organizationId,
    consumingLegalEntityId,
    providerLegalEntityId,
  }: { organizationId: string; consumingLegalEntityId: string; providerLegalEntityId: string }
): Promise<unknown> {
  if (providerLegalEntityId === consumingLegalEntityId) {
    throw new AppError('An entity cannot provide an intra-group service to itself', 400);
  }
  const entity = await deps.legalEntityRepo.findByIdScoped(organizationId, providerLegalEntityId);
  if (!entity) {
    throw new AppError('Provider group entity not found', 404);
  }
  if (!entity.isGroupEntity) {
    throw new AppError('The named provider entity is not a group entity (is_group_entity=false)', 400);
  }
  return deps.providerGraphRepo.findOrCreateGroupProviderNode(organizationId, {
    legalEntityId: entity.id,
    name: entity.name,
    lei: entity.lei ?? null,
  });
}

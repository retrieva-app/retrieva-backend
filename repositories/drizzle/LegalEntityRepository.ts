/**
 * Drizzle LegalEntityRepository (RTV-36). The DORA financial-entity dimension of the
 * arrangement star (domain-model ADR §1, §8). Org-scoped; every read AND-s the RTV-54
 * entity-isolation condition so a legal entity is only visible within its granted scope.
 */
import { and, eq, asc } from 'drizzle-orm';
import { BaseDrizzleRepository } from './BaseDrizzleRepository.js';
import { legalEntities } from '../../db/schema/index.js';
import { entityScopeCondition, legalEntityScopeCondition } from '../../services/security/entityScope.js';

export class LegalEntityRepository extends BaseDrizzleRepository {
  constructor(opts = {}) {
    super(legalEntities, opts);
  }

  async listByOrg(organizationId: string) {
    return this.find(
      and(
        eq(legalEntities.organizationId, organizationId),
        entityScopeCondition(legalEntities.organizationId, { action: 'arrangement:read' }),
        legalEntityScopeCondition(legalEntities.id, { action: 'arrangement:read' })
      ),
      { orderBy: [asc(legalEntities.name)] }
    );
  }

  /** One legal entity by id within the org + entity scope (null if not found / out of scope). */
  async findByIdScoped(organizationId: string, id: string) {
    const rows = await this.find(
      and(
        eq(legalEntities.organizationId, organizationId),
        eq(legalEntities.id, id),
        entityScopeCondition(legalEntities.organizationId, { action: 'arrangement:read' }),
        legalEntityScopeCondition(legalEntities.id, { action: 'arrangement:read' })
      ),
      { limit: 1 }
    );
    return rows[0] ?? null;
  }
}

export const legalEntityRepository = new LegalEntityRepository();

/**
 * Drizzle ConversationRepository. Tenant-scoped by the ORGANIZATION (Phase 1b) — extends
 * TenantScopedRepository so every read/write is AND-ed with the active organization and
 * create() stamps it. This is what lets an org-wide DORA Copilot chat (no pinned
 * workspace) work end-to-end: the conversation isolation key is the org, while
 * `workspaceId` becomes an OPTIONAL contextual tag (nullable). `title` is NOT encrypted,
 * so search is a SQL ILIKE.
 */
import { and, eq, gte, ilike, sql, desc } from 'drizzle-orm';
import { TenantScopedRepository } from './TenantScopedRepository.js';
import { conversations } from '../../db/schema/index.js';
import { escapeRegExp } from '../../utils/core/escapeRegExp.js';
import { safeEncrypt, safeDecrypt } from '../../utils/security/fieldEncryption.js';

export class ConversationRepository extends TenantScopedRepository {
  constructor(opts: { db?: unknown } = {}) {
    super(conversations, { tenantKey: 'organizationId', ...opts });
  }

  /** create() (base) stamps organization_id from context — don't pass it here. The
   *  optional workspaceId is a contextual tag (null = org-wide conversation). */
  async createConversation(
    { title, userId, workspaceId }: { title?: string; userId?: string | null; workspaceId?: string | null } = {}
  ) {
    return this.create({
      title: title || 'New Conversation',
      userId: userId ?? null,
      workspaceId: workspaceId ?? null,
    });
  }

  async findByUser(userId: string, { limit }: { limit?: number } = {}) {
    return this.find(eq(conversations.userId, userId), {
      orderBy: desc(conversations.updatedAt),
      limit,
    });
  }

  async findByUserPaginated(
    userId: string,
    { page = 1, limit = 20 }: { page?: number; limit?: number } = {}
  ) {
    return this.findPaginated(eq(conversations.userId, userId), {
      page,
      limit,
      orderBy: desc(conversations.updatedAt),
    });
  }

  async updateTitle(id: string, title: string) {
    return this.updateById(id, { title: String(title).trim() });
  }

  /** messageCount += count, lastMessageAt = now — tenant+id scoped. */
  async incrementMessageCount(id: string, count = 1) {
    const [row] = await this.updateWhere(eq(conversations.id, id), {
      messageCount: sql`${conversations.messageCount} + ${count}`,
      lastMessageAt: new Date(),
    });
    return row ?? null;
  }

  async touchLastMessage(id: string) {
    return this.updateById(id, { lastMessageAt: new Date() });
  }

  /** Decrypt the stored rolling-summary (encrypted at rest, like messages.content). */
  decryptSummary(encrypted: string | null | undefined): string | null {
    return encrypted ? String(safeDecrypt(encrypted)) : null;
  }

  /** Persist the rolling-summary + how many messages it now covers (tenant+id scoped). */
  async saveSummary(id: string, { summary, summaryMessageCount }: { summary: string; summaryMessageCount: number }) {
    return this.updateById(id, {
      summary: summary ? safeEncrypt(summary) : null,
      summaryMessageCount,
    });
  }

  async getRecentConversations(userId: string, limit = 10) {
    return this.find(eq(conversations.userId, userId), {
      orderBy: desc(conversations.updatedAt),
      limit,
    });
  }

  async searchByTitle(userId: string, searchTerm: string) {
    const term = escapeRegExp(String(searchTerm).slice(0, 200));
    return this.find(
      and(eq(conversations.userId, userId), ilike(conversations.title, `%${term}%`)),
      {
        orderBy: desc(conversations.updatedAt),
      }
    );
  }

  async getActiveConversations(userId: string, daysActive = 7) {
    const cutoff = new Date(Date.now() - daysActive * 24 * 60 * 60 * 1000);
    return this.find(
      and(eq(conversations.userId, userId), gte(conversations.lastMessageAt, cutoff)),
      {
        orderBy: desc(conversations.lastMessageAt),
      }
    );
  }

  async deleteConversation(id: string) {
    return this.deleteById(id);
  }

  async deleteUserConversations(userId: string) {
    return this.deleteWhere(eq(conversations.userId, userId));
  }

  async countByUser(userId: string) {
    return this.count(eq(conversations.userId, userId));
  }

  async getEmptyConversations(userId: string) {
    return this.find(and(eq(conversations.userId, userId), eq(conversations.messageCount, 0)), {
      orderBy: desc(conversations.createdAt),
    });
  }

  async cleanupEmptyConversations(userId: string, daysOld = 7) {
    const cutoff = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);
    return this.deleteWhere(
      and(
        eq(conversations.userId, userId),
        eq(conversations.messageCount, 0),
        sql`${conversations.createdAt} < ${cutoff}`
      )
    );
  }

  /** Per-user stats (tenant-scoped) — replaces the Mongo $group aggregation. */
  async getUserStats(userId: string) {
    const [r] = await this.db
      .select({
        totalConversations: sql`count(*)::int`,
        totalMessages: sql`coalesce(sum(${conversations.messageCount}), 0)::int`,
        avgMessagesPerConversation: sql`coalesce(avg(${conversations.messageCount}), 0)::float`,
        oldestConversation: sql`min(${conversations.createdAt})`,
        newestConversation: sql`max(${conversations.createdAt})`,
      })
      .from(conversations)
      .where(this._scoped(eq(conversations.userId, userId)));
    return (
      r ?? {
        totalConversations: 0,
        totalMessages: 0,
        avgMessagesPerConversation: 0,
        oldestConversation: null,
        newestConversation: null,
      }
    );
  }
}

export const conversationRepository = new ConversationRepository();

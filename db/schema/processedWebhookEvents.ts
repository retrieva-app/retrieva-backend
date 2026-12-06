// Webhook idempotency (resilience) — Stripe (and any provider) delivers events AT-LEAST-ONCE, so a
// redelivered event must not re-apply a business operation. A row here means "this event id was already
// processed": the webhook controller CLAIMS the id (INSERT ... ON CONFLICT DO NOTHING) before dispatch
// and skips duplicates. Keyed on the provider's own event id (e.g. Stripe `evt_...`).
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const processedWebhookEvents = pgTable('processed_webhook_events', {
  id: text('id').primaryKey(), // provider event id (the idempotency key)
  eventType: text('event_type').notNull(),
  processedAt: timestamp('processed_at').notNull().defaultNow(),
});

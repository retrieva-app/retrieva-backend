import type { Request, Response, NextFunction } from "express";
/**
 * Billing Controller
 *
 * Verifies Stripe webhook signatures and dispatches events to BillingService.
 * Also exposes the customer-portal session endpoint.
 *
 * @module controllers/billingController
 */

import { getStripe, SELF_SERVE_BANDS } from '../config/stripe.js';
import { billingService } from '../services/BillingService.js';
import { catchAsync, sendError, sendSuccess } from '../utils/index.js';
import logger from '../config/logger.js';
import { getDb } from '../config/db.js';
import { processedWebhookEvents } from '../db/schema/index.js';

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

/**
 * Idempotency (resilience): Stripe delivers events AT-LEAST-ONCE, so claim the event id before
 * dispatching. INSERT ... ON CONFLICT DO NOTHING returns a row only on the FIRST delivery; a
 * duplicate returns nothing → the caller skips it. Prevents a redelivered event from re-applying a
 * business operation (double subscription change, double email, …).
 */
async function claimWebhookEvent(eventId: string, eventType: string): Promise<boolean> {
  const claimed = await getDb()
    .insert(processedWebhookEvents)
    .values({ id: eventId, eventType })
    .onConflictDoNothing()
    .returning({ id: processedWebhookEvents.id });
  return claimed.length > 0;
}

/**
 * POST /api/v1/billing/portal — create Stripe Customer Portal session
 */
export const createPortalSession = catchAsync(async (req: Request, res: Response) => {
  const { url } = await billingService.createPortalSession(req.user!.organizationId as string);
  sendSuccess(res, 200, 'Portal session created', { url });
});

/**
 * GET /api/v1/billing/usage — provider count vs the plan's limit (drives the over-limit upgrade prompt).
 */
export const getPlanUsage = catchAsync(async (req: Request, res: Response) => {
  const usage = await billingService.getPlanUsage(req.user!.organizationId as string);
  sendSuccess(res, 200, 'Plan usage', usage);
});

/**
 * POST /api/v1/billing/checkout — self-serve Checkout for a Supervised band (starter/growth/scale).
 * The client picks their band at the end of the trial; Managed/Enterprise are sales-set (not here).
 */
export const createCheckoutSession = catchAsync(async (req: Request, res: Response) => {
  const band = String(req.body?.band || '');
  if (!(SELF_SERVE_BANDS as readonly string[]).includes(band)) {
    return sendError(res, 400, `Invalid plan. Choose one of: ${SELF_SERVE_BANDS.join(', ')}`);
  }
  const { url } = await billingService.createCheckoutSession(
    req.user!.organizationId as string,
    band,
    req.user!.email,
  );
  sendSuccess(res, 200, 'Checkout session created', { url });
});

/**
 * Webhook entry point (raw body required — mounted before express.json())
 */
export async function handleStripeWebhook(req: Request, res: Response) {
  const sig = req.headers['stripe-signature'];

  let event;
  try {
    event = getStripe().webhooks.constructEvent(req.body, sig as string, WEBHOOK_SECRET as string);
  } catch (err: unknown) {
    logger.warn('Stripe webhook signature verification failed', {
      service: 'billing',
      error: (err instanceof Error ? err.message : String(err)),
    });
    return sendError(res, 400, `Webhook Error: ${(err instanceof Error ? err.message : String(err))}`);
  }

  // Idempotency: dedup Stripe's at-least-once (re)deliveries before touching any business state.
  try {
    if (!(await claimWebhookEvent(event.id, event.type))) {
      logger.info('Stripe webhook duplicate ignored (already processed)', {
        service: 'billing',
        eventId: event.id,
        eventType: event.type,
      });
      return res.json({ received: true, duplicate: true });
    }
  } catch (err: unknown) {
    logger.error('Stripe webhook idempotency claim failed', {
      service: 'billing',
      eventId: event.id,
      error: err instanceof Error ? err.message : String(err),
    });
    // Fail-safe: if the dedup store is unreachable, still process (at-least-once is better than dropping
    // a real event) — the handlers are largely set-state/idempotent by nature.
  }

  try {
    await billingService.dispatchWebhookEvent(event);
    res.json({ received: true });
  } catch (err: unknown) {
    logger.error('Stripe webhook handler error', {
      service: 'billing',
      eventType: event.type,
      error: (err instanceof Error ? err.message : String(err)),
    });
    // Return 200 anyway to prevent Stripe retries for internal errors
    res.json({ received: true, warning: 'Handler error logged' });
  }
}

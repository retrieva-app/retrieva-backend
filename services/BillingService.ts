 
import { eq, sql } from 'drizzle-orm';
import { getStripe, PRICE_TO_PLAN, STRIPE_STATUS_MAP, priceIdForBand, PLAN_LIMITS } from '../config/stripe.js';
import { AppError } from '../utils/index.js';
import { organizationRepository } from '../repositories/index.js';
import { emailService } from './emailService.js';
import { getDb } from '../config/db.js';
import { arrangements } from '../db/schema/index.js';
import logger from '../config/logger.js';

function resolvePlan(subscription: any) {
  const priceId = subscription.items?.data?.[0]?.price?.id;
  return PRICE_TO_PLAN[priceId] || 'starter';
}

class BillingService {
  organizationRepo: any;
  emailService: any;
  stripeFactory: any;
  logger: any;

  constructor(deps: Record<string, any> = {}) {
    this.organizationRepo = deps.organizationRepo || organizationRepository;
    this.emailService = deps.emailService || emailService;
    this.stripeFactory = deps.stripeFactory || getStripe;
    this.logger = deps.logger || logger;
  }

  async findOrgByCustomerId(customerId: string) {
    const customer = await this.stripeFactory().customers.retrieve(customerId);
    if (!customer || customer.deleted) return null;

    const orgId = customer.metadata?.organizationId;
    if (!orgId) return null;

    return this.organizationRepo.findById(orgId);
  }

  async handleSubscriptionUpdated(subscription: any) {
    const org = await this.findOrgByCustomerId(subscription.customer);
    if (!org) return;

    const plan = resolvePlan(subscription);
    const planStatus = STRIPE_STATUS_MAP[subscription.status as keyof typeof STRIPE_STATUS_MAP] || 'past_due';
    const trialEndsAt = subscription.trial_end ? new Date(subscription.trial_end * 1000) : null;

    await this.organizationRepo.updateById(org.id, { plan, planStatus, trialEndsAt });

    this.logger.info('Subscription updated', {
      service: 'billing',
      orgId: org.id,
      plan,
      planStatus,
      trialEndsAt,
    });
  }

  async handleSubscriptionDeleted(subscription: any) {
    const org = await this.findOrgByCustomerId(subscription.customer);
    if (!org) return;

    await this.organizationRepo.updateById(org.id, { planStatus: 'canceled' });

    this.logger.info('Subscription canceled', { service: 'billing', orgId: org.id });
  }

  async handleTrialWillEnd(subscription: any) {
    const org = await this.findOrgByCustomerId(subscription.customer);
    if (!org) return;

    const trialEndsAt = subscription.trial_end ? new Date(subscription.trial_end * 1000) : null;

    // Best-effort email — do not block webhook response
    this.emailService
      .sendEmail({
        to: subscription.customer_email || org.email,
        subject: 'Your Retrieva trial ends in 3 days',
        html: `
        <p>Your 20-day free trial on <strong>Retrieva</strong> will end on
        <strong>${trialEndsAt ? trialEndsAt.toDateString() : 'soon'}</strong>.</p>
        <p>Add a payment method in your billing settings to continue using Retrieva
        without interruption.</p>
        <p><a href="${process.env.FRONTEND_URL}/settings/billing">Manage billing</a></p>
      `,
      })
      .catch((err: any) => {
        this.logger.warn('Failed to send trial_will_end email', {
          service: 'billing',
          orgId: org.id,
          error: err.message,
        });
      });

    this.logger.info('Trial will end event received', {
      service: 'billing',
      orgId: org.id,
      trialEndsAt,
    });
  }

  async handlePaymentSucceeded(invoice: any) {
    if (!invoice.subscription) return;

    const org = await this.findOrgByCustomerId(invoice.customer);
    if (!org) return;

    await this.organizationRepo.updateById(org.id, { planStatus: 'active' });

    this.logger.info('Payment succeeded — plan activated', {
      service: 'billing',
      orgId: org.id,
    });
  }

  async handlePaymentFailed(invoice: any) {
    if (!invoice.subscription) return;

    const org = await this.findOrgByCustomerId(invoice.customer);
    if (!org) return;

    await this.organizationRepo.updateById(org.id, { planStatus: 'past_due' });

    this.logger.info('Payment failed — plan set to past_due', {
      service: 'billing',
      orgId: org.id,
    });
  }

  async dispatchWebhookEvent(event: any) {
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        return this.handleSubscriptionUpdated(event.data.object);
      case 'customer.subscription.deleted':
        return this.handleSubscriptionDeleted(event.data.object);
      case 'customer.subscription.trial_will_end':
        return this.handleTrialWillEnd(event.data.object);
      case 'invoice.payment_succeeded':
        return this.handlePaymentSucceeded(event.data.object);
      case 'invoice.payment_failed':
        return this.handlePaymentFailed(event.data.object);
      default:
        // Silently ignore unhandled event types
        return undefined;
    }
  }

  /**
   * Plan usage vs the band's provider limit — drives the "allow + upgrade prompt" enforcement.
   * We never block adding a provider (an incomplete register is a DORA gap); we surface over-limit.
   */
  async getPlanUsage(organizationId: string) {
    const org = await this.organizationRepo.findById(organizationId);
    const plan = (org?.plan as keyof typeof PLAN_LIMITS) || 'starter';
    const rawLimit = PLAN_LIMITS[plan]?.vendors ?? Infinity;
    const limit = rawLimit === Infinity ? null : rawLimit;
    const [row] = await getDb()
      .select({ c: sql<number>`count(*)::int` })
      .from(arrangements)
      .where(eq(arrangements.organizationId, organizationId));
    const providerCount = Number(row?.c ?? 0);
    return { plan, providerCount, limit, overLimit: limit != null && providerCount > limit };
  }

  async createPortalSession(organizationId: string) {
    const org = await this.organizationRepo.findById(organizationId, {
      select: 'stripeCustomerId',
    });
    if (!org?.stripeCustomerId) {
      throw new AppError('Billing not yet provisioned for this organization', 400);
    }

    const session = await this.stripeFactory().billingPortal.sessions.create({
      customer: org.stripeCustomerId,
      return_url: `${process.env.FRONTEND_URL}/settings/billing`,
    });

    return { url: session.url };
  }

  /**
   * Self-serve Checkout for a Supervised band (starter/growth/scale). Ensures a Stripe customer
   * carrying the org id (so webhooks can resolve the org), then returns a Checkout Session URL.
   * Managed/Enterprise are sales-set, so they are NOT pickable here.
   */
  async createCheckoutSession(organizationId: string, band: string, customerEmail?: string) {
    const priceId = priceIdForBand(band);
    if (!priceId) {
      throw new AppError(`The "${band}" plan is not available for self-serve checkout yet`, 400);
    }

    const org = await this.organizationRepo.findById(organizationId);
    if (!org) throw new AppError('Organization not found', 404);
    const orgRef = String(org.id || org.id || organizationId);

    let customerId = org.stripeCustomerId;
    if (!customerId) {
      const customer = await this.stripeFactory().customers.create({
        email: customerEmail || undefined,
        name: org.name,
        metadata: { organizationId: orgRef },
      });
      customerId = customer.id;
      await this.organizationRepo.updateById(org.id || org.id || organizationId, {
        stripeCustomerId: customerId,
      });
    }

    const session = await this.stripeFactory().checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: orgRef,
      allow_promotion_codes: true,
      success_url: `${process.env.FRONTEND_URL}/settings/billing?checkout=success`,
      cancel_url: `${process.env.FRONTEND_URL}/settings/billing?checkout=cancel`,
    });

    return { url: session.url };
  }
}

export const billingService = new BillingService();
export { BillingService };

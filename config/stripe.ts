import Stripe from 'stripe';

// Lazy singleton — avoids instantiation failure when STRIPE_SECRET_KEY is not
// set (e.g. in test environments). The instance is created on first use.
let _stripe: Stripe | null = null;
export function getStripe(): Stripe {
  if (!_stripe) {
    // Pin the Stripe API version deliberately; cast past the SDK's newer default literal.
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
      apiVersion: '2024-04-10',
    } as unknown as Stripe.StripeConfig);
  }
  return _stripe;
}

// Supervised self-serve bands — priced by third-party estate (number of ICT providers).
// Keep these keys aligned with the pricing page (docs/strategy/pricing-and-gtm.md): starter/growth/scale.
export const PLAN_LIMITS = {
  starter: { vendors: 25, members: 3 },
  growth: { vendors: 100, members: 10 },
  scale: { vendors: 250, members: 30 },
  enterprise: { vendors: Infinity, members: Infinity },
};

/** The bands a client can pick in-app (Managed/Enterprise are sales-set, not self-serve). */
export const SELF_SERVE_BANDS = ['starter', 'growth', 'scale'] as const;
export type SelfServeBand = (typeof SELF_SERVE_BANDS)[number];

const BAND_PRICE_ENV: Record<SelfServeBand, string> = {
  starter: 'STRIPE_PRICE_STARTER',
  growth: 'STRIPE_PRICE_GROWTH',
  scale: 'STRIPE_PRICE_SCALE',
};

/** The configured Stripe Price ID for a band, or null if not provisioned in Stripe yet. */
export function priceIdForBand(band: string): string | null {
  if (!(SELF_SERVE_BANDS as readonly string[]).includes(band)) return null;
  return process.env[BAND_PRICE_ENV[band as SelfServeBand]] || null;
}

// Map Stripe Price IDs → internal plan names (set once products are created in Stripe Dashboard)
export const PRICE_TO_PLAN: Record<string, string> = {
  [process.env.STRIPE_PRICE_STARTER || '']: 'starter',
  [process.env.STRIPE_PRICE_GROWTH || '']: 'growth',
  [process.env.STRIPE_PRICE_SCALE || '']: 'scale',
};

// Map Stripe subscription.status → internal planStatus
export const STRIPE_STATUS_MAP = {
  trialing: 'trialing',
  active: 'active',
  past_due: 'past_due',
  canceled: 'canceled',
  paused: 'paused',
  unpaid: 'past_due',
  incomplete: 'past_due',
};

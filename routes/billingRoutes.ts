/**
 * Billing Routes
 *
 * POST /api/v1/billing/webhook — Stripe webhook (no auth, raw body)
 * POST /api/v1/billing/portal  — Create Stripe Customer Portal session (authenticated)
 *
 * Note: the webhook route is mounted with express.raw() BEFORE express.json()
 * in app.js.
 */

import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { createPortalSession, createCheckoutSession, getPlanUsage } from '../controllers/billingController.js';

const router = express.Router();

router.post('/portal', authenticate, createPortalSession);
router.post('/checkout', authenticate, createCheckoutSession);
router.get('/usage', authenticate, getPlanUsage);

export default router;

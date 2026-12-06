/**
 * RAG-Specific Rate Limiting Middleware
 *
 * SECURITY FIX (GAP 4): Strict rate limiting for expensive RAG endpoints
 * Each RAG request triggers 3+ LLM calls, making them a DDoS vector.
 */

import rateLimit from 'express-rate-limit';
import logger from '../config/logger.js';

/**
 * Generate a rate limit key from request
 * Uses user ID if authenticated, otherwise normalized IP
 */
 
function generateKey(req: any, prefix = "") {
  if (req.user?.userId && req.user.userId !== 'anonymous') {
    return `${prefix}user:${req.user.userId}`;
  }
  // Use a simple IP string (express-rate-limit handles IPv6 normalization by default)
  return `${prefix}ip:${req.ip || 'unknown'}`;
}

/**
 * Tenant (organization) key — the MOST-specific identifier for a multi-tenant AI SaaS. Per-user limits
 * don't bound a tenant's AGGREGATE consumption: a tenant's many users (or farmed accounts) can
 * collectively exhaust the shared LLM budget + backend (noisy-neighbour cost-DoS). The org limiter caps
 * the whole tenant. Falls back to user/IP when there is no org context yet (pre-onboarding).
 */
function orgKey(req: any, prefix = "") {
  const org = req.user?.organizationId;
  return org ? `${prefix}org:${org}` : generateKey(req, prefix);
}

/**
 * Per-ORGANIZATION limiter for the expensive AI (LLM) endpoints — the tenant-wide aggregate ceiling,
 * layered ON TOP of the per-user RAG limiter. Cost control is an architectural requirement here: without
 * it one tenant can drain the shared LLM budget for everyone. Tune via RAG_ORG_HOURLY_MAX.
 */
export const ragOrgLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.RAG_ORG_HOURLY_MAX) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => orgKey(req, 'ragorg:'),
  validate: { ip: false },
  handler: (req, res) => {
    logger.warn('RAG org rate limit exceeded', {
      service: 'rate-limiter',
      organizationId: (req as { user?: { organizationId?: string } }).user?.organizationId,
    });
    res.status(429).json({
      status: 'error',
      message: 'Your organization has reached its hourly AI query limit — please try again later.',
    });
  },
});

/**
 * Upload burst limiter (DoS F2): file uploads are held in memory (up to 25MB × 5 = 125MB per request)
 * on a memory-constrained container, so a burst of concurrent uploads can exhaust RAM. This bounds the
 * burst — per-user when authenticated, per-IP for the public token-gated upload forms (IP is the real
 * client now that trust proxy is set). Complements the multer per-file/-count caps.
 */
export const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => generateKey(req, 'upload:'),
  validate: { ip: false },
  handler: (req, res) => {
    logger.warn('Upload rate limit exceeded', {
      service: 'rate-limiter',
      userId: (req as { user?: { userId?: string } }).user?.userId || 'anonymous',
    });
    res.status(429).json({ status: 'error', message: 'Too many uploads — please slow down.' });
  },
});

/**
 * Strict rate limiter for RAG query endpoints
 * Much lower limits than general API due to expensive LLM operations
 */
export const ragQueryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: (req) => {
    // Authenticated users get higher limits
    if (req.user?.userId && req.user.userId !== 'anonymous') {
      return 100; // 100 requests/hour for authenticated users
    }
    return 20; // 20 requests/hour for anonymous users
  },
  message: {
    status: 'error',
    message: 'Too many RAG queries. Please try again later.',
    retryAfter: '1 hour',
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => generateKey(req, 'rag:'),
  validate: { ip: false }, // trust-proxy validation ON (app sets a safe, non-'true' trust proxy)
  handler: (req, res, next, options) => {
    logger.warn('RAG rate limit exceeded', {
      service: 'rate-limiter',
      ip: req.ip,
      userId: req.user?.userId || 'anonymous',
      path: req.path,
    });
    res.status(429).json(options.message);
  },
  skip: (req) => {
    // Skip rate limiting for health checks
    return req.path.includes('/health');
  },
});

/**
 * Even stricter limiter for streaming endpoints
 * Streaming is more resource-intensive
 */
export const ragStreamLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: (req) => {
    if (req.user?.userId && req.user.userId !== 'anonymous') {
      return 50; // 50 streaming requests/hour for authenticated
    }
    return 10; // 10 streaming requests/hour for anonymous
  },
  message: {
    status: 'error',
    message: 'Too many streaming requests. Please try again later.',
    retryAfter: '1 hour',
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => generateKey(req, 'stream:'),
  validate: { ip: false },
  handler: (req, res, next, options) => {
    logger.warn('RAG streaming rate limit exceeded', {
      service: 'rate-limiter',
      ip: req.ip,
      userId: req.user?.userId || 'anonymous',
      path: req.path,
    });
    res.status(429).json(options.message);
  },
});

/**
 * Burst limiter to prevent rapid-fire requests
 * Blocks if more than 5 requests in 10 seconds
 */
export const ragBurstLimiter = rateLimit({
  windowMs: 10 * 1000, // 10 second window
  max: 5, // Max 5 requests per 10 seconds
  message: {
    status: 'error',
    message: 'Too many requests in short period. Please slow down.',
    retryAfter: '10 seconds',
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => generateKey(req, 'burst:'),
  validate: { ip: false },
  handler: (req, res, next, options) => {
    logger.warn('RAG burst limit exceeded', {
      service: 'rate-limiter',
      ip: req.ip,
      userId: req.user?.userId || 'anonymous',
      path: req.path,
    });
    res.status(429).json(options.message);
  },
});

/**
 * Rate limiter for GET /notifications/count
 *
 * Keyed by user ID (all callers are authenticated).
 * Primary delivery is WebSocket push — HTTP is only the initial load
 * plus a 5-minute reconciliation poll, so we can afford to be generous
 * here without impacting the global 1 000 req/hr shared budget.
 *
 * 120 req/hr headroom: poll (12/hr) + multiple open tabs + manual refreshes.
 */
export const notificationCountLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 120,
  message: {
    status: 'error',
    message: 'Too many notification count requests. Please slow down.',
    retryAfter: '1 hour',
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Use the authenticated user ID so shared IPs (offices, NAT) don't bleed
  // into each other's quota. Falls back to IP when userId is unavailable.
  keyGenerator: (req) => `notif-count:${req.user?.userId || req.ip}`,
  validate: { ip: false, keyGeneratorIpFallback: false },
  handler: (req, res, _next, options) => {
    logger.warn('Notification count rate limit exceeded', {
      service: 'rate-limiter',
      ip: req.ip,
      userId: req.user?.userId || 'anonymous',
    });
    res.status(429).json(options.message);
  },
});

/**
 * Evaluation endpoint limiter (calls external RAGAS service)
 */
export const evaluationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 evaluations per hour
  message: {
    status: 'error',
    message: 'Too many evaluation requests. Please try again later.',
    retryAfter: '1 hour',
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => generateKey(req, 'eval:'),
  validate: { ip: false },
});

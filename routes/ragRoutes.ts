import express from 'express';
import { askQuestion, askQuestionStream } from '../controllers/ragController.js';
import { validateBody } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/workspaceAuth.js';
import { setEntityContext } from '../middleware/setEntityContext.js';
import { setTenantContext } from '../db/tenantContext.js';
import { askQuestionSchema, streamQuestionSchema } from '../validators/schemas.js';
import { ragQueryLimiter, ragBurstLimiter, ragOrgLimiter } from '../middleware/ragRateLimiter.js';
import { chatGate } from '../middleware/chatGate.js';

const router = express.Router();

/**
 * @route   POST /api/v1/rag
 * @desc    Ask a question and get a complete response
 * @access  Private - requires authentication AND workspace membership
 */
router.post(
  '/rag',
  chatGate,
  authenticate,
  // Phase 1b: set the ORG tenant context (from the authenticated user) so the org-scoped
  // ConversationRepository.findById works for a workspace-less (org-wide) conversation.
  setTenantContext,
  // Org-wide DORA Copilot (Phase 1): resolve the caller's entity scope so an org-wide
  // chat turn (no pinned workspace) narrows retrieval to their entity's workspaces.
  setEntityContext,
  requireWorkspaceAccess,
  ragOrgLimiter,
  ragBurstLimiter,
  ragQueryLimiter,
  validateBody(askQuestionSchema),
  askQuestion
);

/**
 * @route   POST /api/v1/rag/stream
 * @desc    Ask a question and stream the answer over SSE
 * @access  Private - requires authentication AND workspace membership
 */
router.post(
  '/rag/stream',
  chatGate,
  authenticate,
  setTenantContext,
  setEntityContext,
  requireWorkspaceAccess,
  ragOrgLimiter,
  ragBurstLimiter,
  ragQueryLimiter,
  validateBody(streamQuestionSchema),
  askQuestionStream
);

export { router as ragRoutes };

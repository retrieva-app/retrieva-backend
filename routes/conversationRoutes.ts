import express from 'express';
import {
  createConversation,
  getConversations,
  getConversation,
  askQuestion,
  submitMessageFeedback,
  updateConversation,
  deleteConversation,
  bulkDeleteConversations,
} from '../controllers/conversationController.js';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/workspaceAuth.js';
import { setEntityContext } from '../middleware/setEntityContext.js';
import { setTenantContext } from '../db/tenantContext.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  createConversationSchema,
  updateConversationSchema,
  askInConversationSchema,
  bulkDeleteConversationsSchema,
  idParamsSchema,
  conversationMessageParamsSchema,
  messageFeedbackSchema,
  listConversationsQuerySchema,
} from '../validators/schemas.js';

const router = express.Router();

// Conversation management — every route requires authentication AND workspace
// access. requireWorkspaceAccess rejects an X-Workspace-Id the caller is not a
// member of; per-conversation access is further enforced by ownership (BOLA)
// checks in the controllers/services.
router.post(
  '/',
  authenticate,
  requireWorkspaceAccess,
  validateBody(createConversationSchema),
  createConversation
);
router.get(
  '/',
  authenticate,
  requireWorkspaceAccess,
  validateQuery(listConversationsQuerySchema),
  getConversations
);
router.post(
  '/bulk-delete',
  authenticate,
  requireWorkspaceAccess,
  validateBody(bulkDeleteConversationsSchema),
  bulkDeleteConversations
); // Must be before /:id routes
router.get(
  '/:id',
  authenticate,
  requireWorkspaceAccess,
  validateParams(idParamsSchema),
  getConversation
);
router.patch(
  '/:id',
  authenticate,
  requireWorkspaceAccess,
  validateParams(idParamsSchema),
  validateBody(updateConversationSchema),
  updateConversation
);
router.delete(
  '/:id',
  authenticate,
  requireWorkspaceAccess,
  validateParams(idParamsSchema),
  deleteConversation
);

// Ask question in conversation
router.post(
  '/:id/ask',
  authenticate,
  // Phase 1b: set the ORG tenant context so the org-scoped ConversationRepository.findById
  // (reached via the RAG service) resolves a workspace-less (org-wide) conversation.
  setTenantContext,
  // Org-wide DORA Copilot (Phase 1): resolve entity scope for a workspace-less
  // conversation so org-wide retrieval stays inside the caller's entity.
  setEntityContext,
  requireWorkspaceAccess,
  validateParams(idParamsSchema),
  validateBody(askInConversationSchema),
  askQuestion
);

// RTV-73 — submit/clear feedback on an assistant message (feeds the Langfuse user_rating score).
router.post(
  '/:id/messages/:messageId/feedback',
  authenticate,
  requireWorkspaceAccess,
  validateParams(conversationMessageParamsSchema),
  validateBody(messageFeedbackSchema),
  submitMessageFeedback
);

export { router as conversationRoutes };

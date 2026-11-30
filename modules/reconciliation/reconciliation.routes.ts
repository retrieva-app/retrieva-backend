import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validateParams } from '../../middleware/validate.js';
import { idParam } from '../../validators/params.js';
import {
  runReconciliationHandler,
  listReconciliationCases,
  decideReconciliationCase,
} from './reconciliation.controller.js';

// Cross-source reconciliation (RTV-gap-2) — mounted at /api/v1/reconciliation with setEntityContext
// (RTV-54). POST /run detects contradictions across contract/service/supplier sources for the org (or a
// single ?arrangementId=) and writes prioritised cases to the inbox; a human acknowledges/resolves/
// dismisses. Deterministic + idempotent (re-runs reconverge). It informs — it never auto-mutates data.
const router = Router();

router.post('/run', authenticate, runReconciliationHandler);
router.get('/', authenticate, listReconciliationCases);
router.patch('/:id', authenticate, validateParams(idParam), decideReconciliationCase);

export default router;

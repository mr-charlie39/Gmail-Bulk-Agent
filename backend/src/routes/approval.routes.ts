import { Router } from 'express';
import { ApprovalController } from '../controllers/approval.controller';
import { requireAuth } from '../middleware/auth';

const router = Router();

router.use(requireAuth);
router.get('/pending', ApprovalController.getPending);
router.get('/queue', ApprovalController.getQueue);
router.put('/:id/update', ApprovalController.updateDraft);
router.post('/:id/approve', ApprovalController.approve);
router.post('/:id/reject', ApprovalController.reject);
router.post('/:id/retry', ApprovalController.retry);
router.post('/batch-approve', ApprovalController.batchApprove);

export default router;

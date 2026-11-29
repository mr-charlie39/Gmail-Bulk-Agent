import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { MailboxController } from '../controllers/mailbox.controller';
import type { AuthRequest } from '../types';

const router = Router();

const mailboxLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const authReq = req as AuthRequest;
    return authReq.user?.id ? `mailbox:${authReq.user.id}` : `mailbox:${req.ip || 'unknown'}`;
  },
  message: {
    code: 'RATE_LIMITED',
    error: 'Too many mailbox configuration or verification attempts. Please try again shortly.',
  },
});

router.use(mailboxLimiter);

router.get('/presets', MailboxController.presets);
router.get('/', MailboxController.list);
router.post('/', MailboxController.create);
router.put('/:id', MailboxController.update);
router.delete('/:id', MailboxController.remove);
router.post('/:id/pause', MailboxController.pause);
router.post('/:id/resume', MailboxController.resume);
router.post('/:id/test', MailboxController.test);

export default router;

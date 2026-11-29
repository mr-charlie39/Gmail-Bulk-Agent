import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { UnsubscribeController } from '../controllers/unsubscribe.controller';

const router = Router();

const unsubscribeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(unsubscribeLimiter);
router.get('/', UnsubscribeController.handleGet);
router.post('/', UnsubscribeController.handlePost);

export default router;

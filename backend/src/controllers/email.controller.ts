import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import { EmailQueueService } from '../services/emailQueue.service';

export class EmailController {
  public static async sendEmail(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const enqueueResult = await EmailQueueService.enqueueApprovedEmails(req.user!.id, [id]);
      if (enqueueResult.queuedCount === 0) {
        res.status(400).json({
          success: false,
          error:
            'Email cannot be queued. It must exist in your workspace and be explicitly APPROVED before sending.',
          ...enqueueResult,
        });
        return;
      }

      res.json({
        success: true,
        status: 'QUEUED',
        ...enqueueResult,
      });
    } catch (error: any) {
      if (error?.statusCode === 400 || error?.statusCode === 403) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      next(error);
    }
  }

  public static async batchSend(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { emailIds } = req.body;
      if (!Array.isArray(emailIds) || emailIds.length === 0) {
        res.status(400).json({ error: 'emailIds array is required' });
        return;
      }

      const enqueueResult = await EmailQueueService.enqueueApprovedEmails(req.user!.id, emailIds);
      res.status(202).json({
        success: true,
        status: 'QUEUED',
        ...enqueueResult,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getProgress(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const campaignId = typeof req.query.campaignId === 'string' ? req.query.campaignId : undefined;
      const progress = await EmailQueueService.getProgressSummary(req.user!.id, campaignId);
      res.json(progress);
    } catch (error) {
      next(error);
    }
  }
}

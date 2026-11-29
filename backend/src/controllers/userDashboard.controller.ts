import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import { AnalyticsService } from '../services/analytics.service';
import { EmailQueueService } from '../services/emailQueue.service';

export class UserDashboardController {
  public static async getDashboard(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const overview = await AnalyticsService.getOverview(userId);
      res.json(overview);
    } catch (error) {
      next(error);
    }
  }

  public static async sendCampaignEmails(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const campaignId = req.params.id as string;

      const enqueueResult = await EmailQueueService.enqueueCampaignApprovedEmails(userId, campaignId);
      if (enqueueResult.totalRequested === 0) {
        res.status(400).json({ error: 'No approved emails found ready for dispatch in this campaign.' });
        return;
      }

      res.status(202).json({
        success: true,
        status: 'QUEUED',
        totalQueued: enqueueResult.queuedCount,
        ...enqueueResult,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getCampaignProgress(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const campaignId = req.params.id as string;
      const progress = await EmailQueueService.getProgressSummary(userId, campaignId);
      res.json(progress);
    } catch (error) {
      next(error);
    }
  }

  public static async getSendReadiness(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const readiness = await EmailQueueService.getSendReadiness(req.user!.id);
      res.json(readiness);
    } catch (error) {
      next(error);
    }
  }

  public static async processSendQueue(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const limit = Math.min(5, Math.max(1, Number(req.body?.limit) || 5));
      const result = await EmailQueueService.processQueuedBatchForUser(req.user!.id, limit);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
}

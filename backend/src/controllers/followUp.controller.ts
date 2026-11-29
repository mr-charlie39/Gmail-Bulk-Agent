import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../types';
import { FollowUpService } from '../services/followUp.service';

const scheduleFollowUpSchema = z.object({
  campaignId: z.string().optional(),
  recipientId: z.string().min(1, 'recipientId is required'),
  generatedEmailId: z.string().optional(),
  sentEmailId: z.string().optional(),
  subject: z.string().max(300).optional(),
  body: z.string().max(10000).optional(),
  promptTemplate: z.string().max(4000).optional(),
  delayDays: z.coerce.number().int().min(1).max(90).default(3),
});

export class FollowUpController {
  public static async list(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const campaignId = typeof req.query.campaignId === 'string' ? req.query.campaignId : undefined;
      const items = await FollowUpService.list(req.user!.id, campaignId);
      res.json(items);
    } catch (error) {
      next(error);
    }
  }

  public static async schedule(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = scheduleFollowUpSchema.parse(req.body);
      const followUp = await FollowUpService.schedule(req.user!.id, validated);
      res.status(201).json(followUp);
    } catch (error) {
      next(error);
    }
  }

  public static async cancel(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const result = await FollowUpService.cancel(id, req.user!.id);
      res.json({ success: true, cancelledCount: result.count });
    } catch (error) {
      next(error);
    }
  }
}

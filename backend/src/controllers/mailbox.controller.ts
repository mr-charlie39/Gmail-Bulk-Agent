import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import { MailboxService } from '../services/mailbox.service';
import {
  createMailboxSchema,
  updateMailboxSchema,
} from '../validators/mailbox.validator';

export class MailboxController {
  public static async presets(_req: AuthRequest, res: Response): Promise<void> {
    res.json(MailboxService.getPresets());
  }

  public static async list(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const mailboxes = await MailboxService.listForUser(req.user!.id);
      res.json(mailboxes);
    } catch (error) {
      next(error);
    }
  }

  public static async create(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = createMailboxSchema.parse(req.body);
      const result = await MailboxService.createMailbox(req.user!.id, validated, req);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  }

  public static async update(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const validated = updateMailboxSchema.parse(req.body);
      const mailbox = await MailboxService.updateMailbox(id, req.user!.id, validated, req);
      res.json({ mailbox });
    } catch (error) {
      next(error);
    }
  }

  public static async remove(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const result = await MailboxService.deleteMailbox(id, req.user!.id, req);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  public static async pause(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const mailbox = await MailboxService.pauseMailbox(id, req.user!.id, req);
      res.json({ mailbox });
    } catch (error) {
      next(error);
    }
  }

  public static async resume(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const mailbox = await MailboxService.resumeMailbox(id, req.user!.id, req);
      res.json({ mailbox });
    } catch (error) {
      next(error);
    }
  }

  public static async test(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const result = await MailboxService.testMailbox(id, req.user!.id, req);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
}

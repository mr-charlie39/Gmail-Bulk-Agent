import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../types';
import { AttachmentService } from '../services/attachment.service';

const signUploadSchema = z.object({
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(150),
  size: z.coerce.number().int().positive(),
});

const finalizeSchema = z.object({
  storagePath: z.string().min(1).max(500),
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(150),
});

export class AttachmentController {
  public static async getConfig(_req: AuthRequest, res: Response): Promise<void> {
    res.json(AttachmentService.getPublicConfig());
  }

  public static async signUpload(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = signUploadSchema.parse(req.body);
      const result = await AttachmentService.createSignedUploadUrl(
        req.user!.id,
        validated.filename,
        validated.mimeType,
        validated.size
      );
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  public static async finalize(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const validated = finalizeSchema.parse(req.body);
      const attachment = await AttachmentService.finalizeUpload(req.user!.id, validated);
      res.status(201).json(attachment);
    } catch (error) {
      next(error);
    }
  }

  public static async remove(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const result = await AttachmentService.deleteAttachment(id, req.user!.id);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
}

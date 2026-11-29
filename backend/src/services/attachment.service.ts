import crypto from 'crypto';
import { prisma } from '../config/db';
import { env } from '../config/env';
import { ATTACHMENT_LIMITS } from '../config/attachmentConfig';
import {
  validateAttachmentContent,
  validateAttachmentFilename,
} from '../utils/attachmentValidator';
import { AppError } from '../utils/appError';

export class AttachmentService {
  public static isEnabled(): boolean {
    return (
      env.ATTACHMENTS_ENABLED === 'true' &&
      Boolean(env.SUPABASE_URL) &&
      Boolean(env.SUPABASE_SERVICE_ROLE_KEY)
    );
  }

  public static getPublicConfig() {
    return {
      enabled: this.isEnabled(),
      maxFiles: ATTACHMENT_LIMITS.maxFiles,
      maxTotalBytes: ATTACHMENT_LIMITS.maxTotalBytes,
      allowedExtensions: ATTACHMENT_LIMITS.allowedExtensions,
      allowedMimeTypes: ATTACHMENT_LIMITS.allowedMimeTypes,
    };
  }

  private static getSupabaseBase(): { url: string; key: string; bucket: string } {
    if (!this.isEnabled()) {
      throw new AppError(
        'File attachments are not enabled or storage is not configured.',
        400,
        'VALIDATION_ERROR'
      );
    }
    return {
      url: env.SUPABASE_URL!.replace(/\/+$/, ''),
      key: env.SUPABASE_SERVICE_ROLE_KEY!,
      bucket: env.SUPABASE_STORAGE_BUCKET || 'email-attachments',
    };
  }

  public static async createSignedUploadUrl(
    userId: string,
    filename: string,
    mimeType: string,
    size: number
  ) {
    const { url, key, bucket } = this.getSupabaseBase();
    const { sanitizedFilename } = validateAttachmentFilename(filename);

    if (size <= 0 || size > ATTACHMENT_LIMITS.maxTotalBytes) {
      throw new AppError(
        `Attachment size must be between 1 byte and ${ATTACHMENT_LIMITS.maxTotalBytes} bytes.`,
        400,
        'VALIDATION_ERROR'
      );
    }

    const storagePath = `${userId}/${Date.now()}-${crypto.randomUUID()}-${sanitizedFilename}`;
    const res = await fetch(`${url}/storage/v1/object/upload/sign/${bucket}/${storagePath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase signed upload URL failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { url?: string; signedURL?: string; token?: string };
    const signedPath = data.url || data.signedURL || '';
    const uploadUrl = signedPath.startsWith('http') ? signedPath : `${url}/storage/v1${signedPath}`;

    return {
      uploadUrl,
      storagePath,
      sanitizedFilename,
      mimeType,
    };
  }

  public static async downloadFromStorage(storagePath: string): Promise<Buffer> {
    const { url, key, bucket } = this.getSupabaseBase();
    const res = await fetch(`${url}/storage/v1/object/authenticated/${bucket}/${storagePath}`, {
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
      },
    });

    if (!res.ok) {
      throw new AppError(
        `Attachment could not be retrieved from storage (${res.status}).`,
        400,
        'ATTACHMENT_MISSING'
      );
    }

    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  public static async finalizeUpload(
    userId: string,
    params: { storagePath: string; filename: string; mimeType: string }
  ) {
    if (!params.storagePath.startsWith(`${userId}/`)) {
      throw new AppError('Tenant Violation: Invalid attachment storage path.', 403, 'TENANT_VIOLATION');
    }

    const buffer = await this.downloadFromStorage(params.storagePath);
    const validated = validateAttachmentContent({
      filename: params.filename,
      mimeType: params.mimeType,
      buffer,
    });

    return prisma.attachment.create({
      data: {
        userId,
        filename: validated.sanitizedFilename,
        mimeType: params.mimeType || 'application/octet-stream',
        size: validated.size,
        sha256: validated.sha256,
        storagePath: params.storagePath,
      },
    });
  }

  public static async deleteAttachment(id: string, userId: string) {
    const existing = await prisma.attachment.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new AppError('Attachment not found.', 404, 'NOT_FOUND');
    }
    await prisma.attachment.delete({ where: { id: existing.id } });
    return { success: true };
  }
}

import crypto from 'crypto';
import path from 'path';
import {
  ATTACHMENT_LIMITS,
  DISALLOWED_DANGEROUS_EXTENSIONS,
} from '../config/attachmentConfig';
import { AppError } from './appError';

export function sanitizeAttachmentFilename(rawFilename: string): string {
  const base = path.basename(rawFilename || 'attachment');
  // Remove control chars, path separators, quotes, and collapse whitespace
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();
  return cleaned || 'attachment';
}

export function validateAttachmentFilename(rawFilename: string): {
  sanitizedFilename: string;
  extension: string;
} {
  const sanitizedFilename = sanitizeAttachmentFilename(rawFilename);
  const parts = sanitizedFilename.toLowerCase().split('.');
  if (parts.length < 2) {
    throw new AppError(
      `Attachment "${sanitizedFilename}" must have an allowed file extension.`,
      400,
      'VALIDATION_ERROR'
    );
  }

  const ext = parts[parts.length - 1];
  if (!(ATTACHMENT_LIMITS.allowedExtensions as readonly string[]).includes(ext)) {
    throw new AppError(
      `File type ".${ext}" is not allowed. Permitted: ${ATTACHMENT_LIMITS.allowedExtensions.join(', ')}.`,
      400,
      'VALIDATION_ERROR'
    );
  }

  // Reject double extensions (e.g. invoice.pdf.exe or doc.exe.pdf)
  if (parts.length > 2) {
    for (let i = 1; i < parts.length - 1; i += 1) {
      const inner = parts[i];
      if (
        DISALLOWED_DANGEROUS_EXTENSIONS.has(inner) ||
        (ATTACHMENT_LIMITS.allowedExtensions as readonly string[]).includes(inner)
      ) {
        throw new AppError(
          `Double file extensions are not permitted ("${sanitizedFilename}").`,
          400,
          'VALIDATION_ERROR'
        );
      }
    }
  }

  return { sanitizedFilename, extension: ext };
}

export function verifyMagicBytes(extension: string, buffer: Buffer): boolean {
  if (!buffer || buffer.length === 0) return false;

  switch (extension) {
    case 'pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'png':
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'jpg':
    case 'jpeg':
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case 'docx':
    case 'xlsx':
    case 'pptx':
      // OOXML formats are ZIP containers starting with PK\x03\x04
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        buffer[2] === 0x03 &&
        buffer[3] === 0x04
      );
    case 'txt':
    case 'csv':
      // Reject binary files containing NUL bytes
      return !buffer.includes(0x00);
    default:
      return false;
  }
}

export function validateAttachmentContent(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): {
  sanitizedFilename: string;
  extension: string;
  size: number;
  sha256: string;
} {
  const { sanitizedFilename, extension } = validateAttachmentFilename(params.filename);

  if (params.buffer.length === 0) {
    throw new AppError(`Attachment "${sanitizedFilename}" is empty.`, 400, 'VALIDATION_ERROR');
  }
  if (params.buffer.length > ATTACHMENT_LIMITS.maxSingleFileBytes) {
    throw new AppError(
      `Attachment "${sanitizedFilename}" exceeds the 10 MB limit.`,
      400,
      'VALIDATION_ERROR'
    );
  }
  if (!verifyMagicBytes(extension, params.buffer)) {
    throw new AppError(
      `Attachment "${sanitizedFilename}" failed file signature (magic bytes) verification for .${extension}.`,
      400,
      'VALIDATION_ERROR'
    );
  }

  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
  return {
    sanitizedFilename,
    extension,
    size: params.buffer.length,
    sha256,
  };
}

import { z } from 'zod';
import { ALLOWED_IMAP_PORTS, ALLOWED_SMTP_PORTS } from '../utils/ssrfGuard';
import { isValidIanaTimezone } from '../utils/mailboxPacing';

const allowedSmtpPortSchema = z
  .coerce.number()
  .int()
  .refine((p) => (ALLOWED_SMTP_PORTS as readonly number[]).includes(p), {
    message: `SMTP port must be one of ${ALLOWED_SMTP_PORTS.join(', ')}`,
  });

const allowedImapPortSchema = z
  .coerce.number()
  .int()
  .refine((p) => (ALLOWED_IMAP_PORTS as readonly number[]).includes(p), {
    message: `IMAP port must be one of ${ALLOWED_IMAP_PORTS.join(', ')}`,
  });

const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .refine((tz) => isValidIanaTimezone(tz), { message: 'Invalid IANA timezone' });

export const createMailboxSchema = z
  .object({
    label: z.string().trim().min(1, 'Mailbox label is required').max(100),
    presetKey: z
      .enum(['gmail_ssl', 'gmail_starttls', 'outlook', 'zoho', 'custom'])
      .optional()
      .default('custom'),
    fromEmail: z.string().trim().email('Valid sender email is required'),
    fromName: z.string().trim().max(120).optional().nullable(),
    smtpHost: z.string().trim().min(1, 'SMTP host is required').max(253),
    smtpPort: allowedSmtpPortSchema,
    smtpSecure: z.boolean().default(true),
    smtpUsername: z.string().trim().min(1, 'SMTP username is required').max(255),
    smtpPassword: z.string().min(1, 'SMTP password or app password is required').max(512),
    imapHost: z.string().trim().max(253).optional().nullable(),
    imapPort: allowedImapPortSchema.optional().nullable(),
    imapSecure: z.boolean().optional().default(true),
    dailyLimit: z.coerce.number().int().min(1).max(1500).optional().default(30),
    minDelaySeconds: z.coerce.number().int().min(5).max(3600).optional().default(30),
    maxDelaySeconds: z.coerce.number().int().min(5).max(7200).optional().default(120),
    sendWindowStart: z.coerce.number().int().min(0).max(23).optional().default(8),
    sendWindowEnd: z.coerce.number().int().min(0).max(23).optional().default(18),
    timezone: timezoneSchema.optional().default('UTC'),
    gradualRampEnabled: z.boolean().optional().default(false),
    rampStepPerDay: z.coerce.number().int().min(1).max(200).optional().default(10),
  })
  .superRefine((data, ctx) => {
    if (data.maxDelaySeconds < data.minDelaySeconds) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxDelaySeconds'],
        message: 'maxDelaySeconds must be greater than or equal to minDelaySeconds',
      });
    }
    if (data.imapHost && !data.imapPort) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imapPort'],
        message: 'imapPort is required when imapHost is provided',
      });
    }
  });

export const updateMailboxSchema = z
  .object({
    label: z.string().trim().min(1).max(100).optional(),
    presetKey: z
      .enum(['gmail_ssl', 'gmail_starttls', 'outlook', 'zoho', 'custom'])
      .optional(),
    fromEmail: z.string().trim().email().optional(),
    fromName: z.string().trim().max(120).optional().nullable(),
    smtpHost: z.string().trim().min(1).max(253).optional(),
    smtpPort: allowedSmtpPortSchema.optional(),
    smtpSecure: z.boolean().optional(),
    smtpUsername: z.string().trim().min(1).max(255).optional(),
    smtpPassword: z.string().min(1).max(512).optional(),
    imapHost: z.string().trim().max(253).optional().nullable(),
    imapPort: allowedImapPortSchema.optional().nullable(),
    imapSecure: z.boolean().optional(),
    dailyLimit: z.coerce.number().int().min(1).max(10000).optional(),
    minDelaySeconds: z.coerce.number().int().min(5).max(3600).optional(),
    maxDelaySeconds: z.coerce.number().int().min(5).max(7200).optional(),
    sendWindowStart: z.coerce.number().int().min(0).max(23).optional(),
    sendWindowEnd: z.coerce.number().int().min(0).max(23).optional(),
    timezone: timezoneSchema.optional(),
    gradualRampEnabled: z.boolean().optional(),
    rampStepPerDay: z.coerce.number().int().min(1).max(200).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.minDelaySeconds !== undefined &&
      data.maxDelaySeconds !== undefined &&
      data.maxDelaySeconds < data.minDelaySeconds
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxDelaySeconds'],
        message: 'maxDelaySeconds must be greater than or equal to minDelaySeconds',
      });
    }
  });

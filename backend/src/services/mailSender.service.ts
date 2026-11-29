import crypto from 'crypto';
import nodemailer from 'nodemailer';
import type SMTPPool from 'nodemailer/lib/smtp-pool';
import { Mailbox, MailboxStatus } from '@prisma/client';
import { prisma } from '../config/db';
import { decrypt } from '../config/encryption';
import {
  ALLOWED_SMTP_PORTS,
  assertSafeMailTarget,
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_GREETING_TIMEOUT_MS,
  SMTP_SOCKET_TIMEOUT_MS,
} from '../utils/ssrfGuard';
import { classifySmtpError, ClassifiedSmtpError } from '../utils/smtpErrorClassifier';
import { buildUnsubscribeUrl, createUnsubscribeToken } from '../utils/unsubscribeToken';
import {
  computeEffectiveDailyLimit,
  computeNextDelaySeconds,
  computeRollingWindowUsage,
  isWithinSendWindow,
} from '../utils/mailboxPacing';
import { logger } from '../utils/logger';
import { logAudit } from '../utils/auditLogger';
import { AppError } from '../utils/appError';
import { AttachmentService } from './attachment.service';

interface CachedPoolEntry {
  fingerprint: string;
  transporter: nodemailer.Transporter<SMTPPool.SentMessageInfo>;
}

const poolCache = new Map<string, CachedPoolEntry>();

export interface SendMessageOptions {
  allowLocalhostTestBypass?: boolean;
  publicApiBaseUrl?: string;
  inReplyTo?: string;
  references?: string;
}

export interface SendExecutionResult {
  success: boolean;
  status: 'SMTP_ACCEPTED' | 'FAILED' | 'DEFERRED';
  mailboxId?: string;
  messageId?: string;
  threadId?: string;
  sentEmailId?: string;
  error?: string;
  classifiedError?: ClassifiedSmtpError;
  deliveryDisclaimer?: string;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildMessagePartsWithUnsubscribe(params: {
  bodyText: string;
  bodyHtml?: string | null;
  unsubscribeUrl: string;
}): { text: string; html: string } {
  const cleanText = params.bodyText.trimEnd();
  const textWithFooter = `${cleanText}\n\n---\nTo unsubscribe from future emails, visit: ${params.unsubscribeUrl}`;

  const baseHtml =
    params.bodyHtml && params.bodyHtml.trim().length > 0
      ? params.bodyHtml
      : `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.6; color: #222222;"><p>${escapeHtml(cleanText)
          .replace(/\n\n/g, '</p><p>')
          .replace(/\n/g, '<br/>')}</p></div>`;

  const footerHtml = `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#6b7280;">If you prefer not to receive future emails, you can <a href="${escapeHtml(
    params.unsubscribeUrl
  )}" style="color:#4b5563;text-decoration:underline;">unsubscribe here</a>.</div>`;

  return {
    text: textWithFooter,
    html: `${baseHtml}${footerHtml}`,
  };
}

export function generateSenderDomainMessageId(fromEmail: string): string {
  const domain = fromEmail.includes('@') ? fromEmail.split('@')[1].trim().toLowerCase() : 'localhost';
  const idPart = crypto.randomUUID().replace(/-/g, '');
  return `<${idPart}.${Date.now()}@${domain}>`;
}

export class MailSenderService {
  /**
   * Closes and evicts a single mailbox's pooled transport (e.g. on auth failure or update).
   */
  public static closeMailboxPool(mailboxId: string): void {
    const existing = poolCache.get(mailboxId);
    if (existing) {
      try {
        existing.transporter.close();
      } catch {
        // Ignore close errors
      }
      poolCache.delete(mailboxId);
    }
  }

  /**
   * Closes all cached Nodemailer transport pools (called on graceful shutdown).
   */
  public static closeAllPools(): void {
    for (const [mailboxId, entry] of poolCache.entries()) {
      try {
        entry.transporter.close();
      } catch {
        // Ignore close errors
      }
      poolCache.delete(mailboxId);
    }
  }

  private static async getPooledTransporter(
    mailbox: Mailbox,
    options?: SendMessageOptions
  ): Promise<nodemailer.Transporter<SMTPPool.SentMessageInfo>> {
    const fingerprint = `${mailbox.smtpHost}:${mailbox.smtpPort}:${mailbox.smtpSecure}:${mailbox.smtpUsername}:${mailbox.keyVersion}:${mailbox.updatedAt.toISOString()}`;
    const cached = poolCache.get(mailbox.id);
    if (cached && cached.fingerprint === fingerprint) {
      return cached.transporter;
    }

    if (cached) {
      this.closeMailboxPool(mailbox.id);
    }

    const plaintextPassword = decrypt(
      mailbox.encryptedPassword,
      mailbox.iv,
      mailbox.authTag,
      mailbox.keyVersion
    );

    let connectHost = mailbox.smtpHost;
    let tlsServername = mailbox.smtpHost;

    if (!options?.allowLocalhostTestBypass) {
      const target = await assertSafeMailTarget(
        mailbox.smtpHost,
        mailbox.smtpPort,
        ALLOWED_SMTP_PORTS
      );
      connectHost = target.resolvedAddresses[0].address;
      tlsServername = target.host;
    }

    const transporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 3,
      maxMessages: 100,
      host: connectHost,
      port: mailbox.smtpPort,
      secure: mailbox.smtpSecure,
      auth: {
        user: mailbox.smtpUsername,
        pass: plaintextPassword,
      },
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      tls: options?.allowLocalhostTestBypass
        ? { rejectUnauthorized: false }
        : {
            servername: tlsServername,
            minVersion: 'TLSv1.2',
          },
    });

    poolCache.set(mailbox.id, { fingerprint, transporter });
    return transporter;
  }

  /**
   * Selects an ACTIVE mailbox for the user that is within its send window,
   * past nextSendAt, and under its rolling 24h daily limit.
   * Returns null and a suggested retry delay if no mailbox is currently eligible.
   */
  public static async selectEligibleMailbox(
    userId: string,
    preferredMailboxId?: string | null,
    now: Date = new Date()
  ): Promise<{
    mailbox: Mailbox | null;
    reason?: 'NO_MAILBOX' | 'ALL_PAUSED_OR_ERROR' | 'OUTSIDE_WINDOW' | 'DAILY_CAP_REACHED' | 'PACING_COOLDOWN';
    retryDelaySeconds?: number;
  }> {
    const mailboxes = await prisma.mailbox.findMany({
      where: { userId },
      orderBy: [{ nextSendAt: 'asc' }, { sentToday: 'asc' }, { createdAt: 'asc' }],
    });

    if (mailboxes.length === 0) {
      return { mailbox: null, reason: 'NO_MAILBOX' };
    }

    const activeMailboxes = mailboxes.filter((m) => m.status === MailboxStatus.ACTIVE);
    if (activeMailboxes.length === 0) {
      return { mailbox: null, reason: 'ALL_PAUSED_OR_ERROR' };
    }

    // If preferredMailboxId is specified and active, prioritize checking it first
    const ordered = preferredMailboxId
      ? [
          ...activeMailboxes.filter((m) => m.id === preferredMailboxId),
          ...activeMailboxes.filter((m) => m.id !== preferredMailboxId),
        ]
      : activeMailboxes;

    let minCooldownSeconds = Number.POSITIVE_INFINITY;
    let sawDailyCap = false;
    let sawOutsideWindow = false;

    for (const mb of ordered) {
      const rolling = computeRollingWindowUsage(mb.sentToday, mb.windowStartedAt, now);
      const effectiveLimit = computeEffectiveDailyLimit({
        dailyLimit: mb.dailyLimit,
        gradualRampEnabled: mb.gradualRampEnabled,
        rampStepPerDay: mb.rampStepPerDay,
        createdAt: mb.createdAt,
        now,
      });

      if (rolling.sentToday >= effectiveLimit) {
        sawDailyCap = true;
        continue;
      }

      if (!isWithinSendWindow(mb.sendWindowStart, mb.sendWindowEnd, mb.timezone, now)) {
        sawOutsideWindow = true;
        continue;
      }

      if (mb.nextSendAt && mb.nextSendAt.getTime() > now.getTime()) {
        const waitSec = Math.max(1, Math.ceil((mb.nextSendAt.getTime() - now.getTime()) / 1000));
        if (waitSec < minCooldownSeconds) minCooldownSeconds = waitSec;
        continue;
      }

      return { mailbox: mb };
    }

    if (Number.isFinite(minCooldownSeconds)) {
      return {
        mailbox: null,
        reason: 'PACING_COOLDOWN',
        retryDelaySeconds: minCooldownSeconds,
      };
    }

    if (sawOutsideWindow) {
      return {
        mailbox: null,
        reason: 'OUTSIDE_WINDOW',
        retryDelaySeconds: 15 * 60,
      };
    }

    if (sawDailyCap) {
      return {
        mailbox: null,
        reason: 'DAILY_CAP_REACHED',
        retryDelaySeconds: 30 * 60,
      };
    }

    return { mailbox: null, reason: 'ALL_PAUSED_OR_ERROR' };
  }

  /**
   * Marks a mailbox as having sent 1 email and advances nextSendAt by a random delay.
   */
  public static async recordMailboxSendAndPace(
    mailbox: Mailbox,
    now: Date = new Date()
  ): Promise<void> {
    const rolling = computeRollingWindowUsage(mailbox.sentToday, mailbox.windowStartedAt, now);
    const delaySeconds = computeNextDelaySeconds(
      mailbox.minDelaySeconds,
      mailbox.maxDelaySeconds
    );
    const nextSendAt = new Date(now.getTime() + delaySeconds * 1000);

    await prisma.mailbox.update({
      where: { id: mailbox.id },
      data: {
        sentToday: rolling.sentToday + 1,
        windowStartedAt: rolling.windowStartedAt,
        nextSendAt,
      },
    });
  }

  /**
   * Sends a raw MIME message through a specific verified Mailbox.
   * Handles transport pooling, List-Unsubscribe headers, and error classification.
   */
  public static async sendWithMailbox(params: {
    mailbox: Mailbox;
    userId: string;
    to: string;
    subject: string;
    bodyText: string;
    bodyHtml?: string | null;
    recipientId?: string;
    campaignId?: string | null;
    fallbackSenderName?: string;
    attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
    options?: SendMessageOptions;
  }): Promise<{
    messageId: string;
    threadId: string;
    unsubscribeUrl: string;
  }> {
    const { mailbox, userId, to, subject, bodyText, bodyHtml } = params;

    const token = createUnsubscribeToken({
      userId,
      email: to,
      recipientId: params.recipientId,
      campaignId: params.campaignId || undefined,
    });
    const unsubscribeUrl = buildUnsubscribeUrl(token, params.options?.publicApiBaseUrl);

    const { text, html } = buildMessagePartsWithUnsubscribe({
      bodyText,
      bodyHtml,
      unsubscribeUrl,
    });

    const messageId = generateSenderDomainMessageId(mailbox.fromEmail);
    const threadId = params.options?.inReplyTo || messageId;
    const displayName = (mailbox.fromName || params.fallbackSenderName || '').trim();
    const fromHeader = displayName
      ? { name: displayName, address: mailbox.fromEmail }
      : mailbox.fromEmail;

    const headers: Record<string, string> = {
      'Message-ID': messageId,
      'List-Unsubscribe': `<mailto:${mailbox.fromEmail}?subject=unsubscribe>, <${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };

    if (params.options?.inReplyTo) {
      headers['In-Reply-To'] = params.options.inReplyTo;
      headers['References'] = params.options.references || params.options.inReplyTo;
    }

    const transporter = await this.getPooledTransporter(mailbox, params.options);

    const info = await transporter.sendMail({
      from: fromHeader,
      replyTo: mailbox.fromEmail,
      to,
      subject,
      text,
      html,
      headers,
      ...(params.attachments && params.attachments.length > 0
        ? { attachments: params.attachments }
        : {}),
    });

    const accepted = Array.isArray(info?.accepted) ? info.accepted : [];
    const rejected = Array.isArray(info?.rejected) ? info.rejected : [];
    if (rejected.length > 0 || accepted.length === 0) {
      throw new Error(
        `SMTP server did not accept recipient ${to} (response: ${info?.response || 'rejected'}).`
      );
    }

    const finalMessageId = info?.messageId || messageId;
    await this.recordMailboxSendAndPace(mailbox, new Date());

    return {
      messageId: finalMessageId,
      threadId,
      unsubscribeUrl,
    };
  }

  /**
   * Dispatches an approved (or queued) GeneratedEmail via SMTP.
   * Enforces tenant isolation, active account, human approval gate,
   * atomic SENDING state claim, duplicate prevention, suppression list check,
   * error classification, and audit logging.
   */
  public static async sendApprovedEmail(
    generatedEmailId: string,
    userId: string,
    options?: SendMessageOptions & {
      mailboxOverride?: Mailbox;
      fromQueueWorker?: boolean;
    }
  ): Promise<SendExecutionResult> {
    const emailRecord = await prisma.generatedEmail.findUnique({
      where: { id: generatedEmailId },
      include: {
        recipient: true,
        campaign: true,
        attachments: {
          include: { attachment: true },
        },
        user: {
          select: { id: true, status: true, email: true, fullName: true },
        },
      },
    });

    if (!emailRecord) {
      throw new AppError(`Generated email record ${generatedEmailId} not found.`, 404, 'NOT_FOUND');
    }

    // 1. Strict Tenant Isolation Check
    if (emailRecord.userId !== userId) {
      throw new AppError(
        "Tenant Violation: Unauthorized attempt to access another user's email.",
        403,
        'TENANT_VIOLATION'
      );
    }

    // 2. Strict Account Active Check
    if (emailRecord.user.status !== 'ACTIVE') {
      throw new AppError(
        'Account Deactivated: Inactive accounts cannot dispatch emails.',
        403,
        'ACCOUNT_INACTIVE'
      );
    }

    // 3. Strict Human Approval Gate Check (must have been APPROVED or QUEUED after approval)
    const allowedStates = ['APPROVED', 'QUEUED'];
    const currentStatus = emailRecord.status || emailRecord.approvalStatus;
    if (!allowedStates.includes(currentStatus)) {
      throw new AppError(
        `Safety Guardrail Violation: Email status is "${currentStatus}". Explicit approval is required before sending.`,
        400,
        'NOT_APPROVED'
      );
    }

    // 4. Atomic claim -> SENDING (prevents concurrent double-send!)
    const claim = await prisma.generatedEmail.updateMany({
      where: {
        id: generatedEmailId,
        userId,
        status: { in: ['APPROVED', 'QUEUED'] },
      },
      data: {
        status: 'SENDING',
        approvalStatus: 'SENDING',
        sendingStartedAt: new Date(),
      },
    });

    if (claim.count !== 1) {
      throw new AppError(
        `Concurrent Send Blocked: Email ${generatedEmailId} is already being dispatched or has already completed.`,
        409,
        'CONCURRENT_SEND'
      );
    }

    // Helper to release claim back to APPROVED/QUEUED if deferred before SMTP send
    const releaseClaim = async (targetStatus: 'APPROVED' | 'QUEUED') => {
      await prisma.generatedEmail.updateMany({
        where: { id: generatedEmailId, userId, status: 'SENDING' },
        data: { status: targetStatus, approvalStatus: targetStatus },
      });
    };

    try {
      // 5. Duplicate Dispatch Prevention (secondary DB guard against identical subject+recipient already accepted)
      const alreadySent = await prisma.sentEmail.findFirst({
        where: {
          userId,
          recipientId: emailRecord.recipientId,
          subject: emailRecord.subject,
          status: { in: ['SMTP_ACCEPTED', 'BOUNCED', 'REPLIED'] },
        },
      });

      if (alreadySent) {
        const msg = `Duplicate Prevention: An email with identical subject was already dispatched to ${emailRecord.recipient.email} (Message ID: ${alreadySent.messageId || alreadySent.id}).`;
        await prisma.generatedEmail.update({
          where: { id: generatedEmailId },
          data: { status: 'FAILED', approvalStatus: 'FAILED', errorMessage: msg },
        });
        throw new Error(msg);
      }

      // 6. Suppression List Verification
      const normalizedRecipientEmail = emailRecord.recipient.email.trim().toLowerCase();
      const isSuppressed = await prisma.suppressionEntry.findUnique({
        where: {
          userId_email: {
            userId,
            email: normalizedRecipientEmail,
          },
        },
      });

      if (isSuppressed) {
        const errMsg = `Recipient ${normalizedRecipientEmail} is in suppression list (Reason: ${isSuppressed.reason})`;
        await prisma.sentEmail.create({
          data: {
            userId,
            campaignId: emailRecord.campaignId,
            recipientId: emailRecord.recipientId,
            subject: emailRecord.subject,
            status: 'FAILED',
            errorMessage: errMsg,
          },
        });
        await prisma.generatedEmail.update({
          where: { id: generatedEmailId },
          data: { status: 'CANCELLED', approvalStatus: 'CANCELLED', errorMessage: errMsg },
        });
        await prisma.followUp.updateMany({
          where: { userId, recipientId: emailRecord.recipientId, status: { in: ['SCHEDULED', 'QUEUED'] } },
          data: { status: 'CANCELLED', cancelReason: 'SUPPRESSED' },
        });
        return {
          success: false,
          status: 'FAILED',
          error: `Recipient is on suppression list (${isSuppressed.reason})`,
        };
      }

      // 7. Select an eligible ACTIVE mailbox (or use override)
      let mailbox = options?.mailboxOverride || null;
      if (!mailbox) {
        const selection = await this.selectEligibleMailbox(userId, emailRecord.mailboxId);
        if (!selection.mailbox) {
          if (options?.fromQueueWorker) {
            await releaseClaim('QUEUED');
            return {
              success: false,
              status: 'DEFERRED',
              error: `Mailbox unavailable (${selection.reason})`,
            };
          }
          await releaseClaim('APPROVED');
          throw new Error(
            selection.reason === 'NO_MAILBOX'
              ? 'No SMTP mailbox configured. Add and verify a mailbox before sending.'
              : `No eligible active mailbox available right now (${selection.reason}).`
          );
        }
        mailbox = selection.mailbox;
      }

      // 8. Load optional attachments from storage (fail with ATTACHMENT_MISSING if unavailable)
      const resolvedAttachments: Array<{ filename: string; content: Buffer; contentType?: string }> = [];
      const linkedAttachments = (emailRecord as any).attachments as
        | Array<{ attachment: { filename: string; mimeType: string; storagePath: string } }>
        | undefined;

      if (linkedAttachments && linkedAttachments.length > 0) {
        for (const link of linkedAttachments) {
          const att = link.attachment;
          const content = await AttachmentService.downloadFromStorage(att.storagePath);
          resolvedAttachments.push({
            filename: att.filename,
            content,
            contentType: att.mimeType,
          });
        }
      }

      // 9. Dispatch over SMTP with Nodemailer
      logger.info(
        `Dispatching email ${generatedEmailId} to ${normalizedRecipientEmail} via mailbox ${mailbox.fromEmail} (${mailbox.smtpHost})...`
      );

      const sentInfo = await this.sendWithMailbox({
        mailbox,
        userId,
        to: normalizedRecipientEmail,
        subject: emailRecord.subject,
        bodyText: emailRecord.body,
        bodyHtml: emailRecord.bodyHtml,
        recipientId: emailRecord.recipientId,
        campaignId: emailRecord.campaignId,
        fallbackSenderName: emailRecord.user.fullName,
        attachments: resolvedAttachments,
        options,
      });

      const sentAt = new Date();
      const sentRecord = await prisma.sentEmail.create({
        data: {
          userId,
          campaignId: emailRecord.campaignId,
          recipientId: emailRecord.recipientId,
          mailboxId: mailbox.id,
          subject: emailRecord.subject,
          messageId: sentInfo.messageId,
          threadId: sentInfo.threadId,
          status: 'SMTP_ACCEPTED',
          sentAt,
        },
      });

      await prisma.generatedEmail.update({
        where: { id: generatedEmailId },
        data: {
          mailboxId: mailbox.id,
          status: 'SMTP_ACCEPTED',
          approvalStatus: 'SMTP_ACCEPTED',
          sentAt,
          errorMessage: null,
        },
      });

      await logAudit({
        actorUserId: userId,
        action: 'SMTP_DISPATCH_ACCEPTED',
        targetUserId: userId,
        metadata: {
          generatedEmailId,
          sentEmailId: sentRecord.id,
          mailboxId: mailbox.id,
          to: normalizedRecipientEmail,
          senderEmail: mailbox.fromEmail,
          messageId: sentInfo.messageId,
        },
      });

      return {
        success: true,
        status: 'SMTP_ACCEPTED',
        mailboxId: mailbox.id,
        messageId: sentInfo.messageId,
        threadId: sentInfo.threadId,
        sentEmailId: sentRecord.id,
        deliveryDisclaimer:
          'Accepted by SMTP server for dispatch. Inbox placement is determined by recipient email providers.',
      };
    } catch (err: any) {
      if (err instanceof AppError && err.code === 'ATTACHMENT_MISSING') {
        await prisma.sentEmail.create({
          data: {
            userId,
            campaignId: emailRecord.campaignId,
            recipientId: emailRecord.recipientId,
            mailboxId: options?.mailboxOverride?.id || emailRecord.mailboxId || null,
            subject: emailRecord.subject,
            status: 'FAILED',
            errorMessage: err.message,
          },
        });
        await prisma.generatedEmail.update({
          where: { id: generatedEmailId },
          data: {
            status: 'FAILED',
            approvalStatus: 'FAILED',
            errorMessage: err.message,
          },
        });
        return {
          success: false,
          status: 'FAILED',
          error: err.message,
        };
      }

      // If error occurred before/during SMTP send, classify it
      const classified = classifySmtpError(err);

      // Re-throw pre-SMTP validation/guardrail errors cleanly if we already handled state
      if (
        err?.message?.startsWith('Duplicate Prevention:') ||
        err?.message?.startsWith('No SMTP mailbox') ||
        err?.message?.startsWith('No eligible active mailbox')
      ) {
        throw err;
      }

      if (classified.authFailure && emailRecord.mailboxId) {
        // Also handled below when mailbox is known; safeguard if mailboxId was set
      }

      // If we are inside a queue worker and the error is retryable, restore QUEUED so pg-boss retry can reclaim it
      if (options?.fromQueueWorker && classified.retryable) {
        await prisma.generatedEmail.updateMany({
          where: { id: generatedEmailId, userId, status: 'SENDING' },
          data: {
            status: 'QUEUED',
            approvalStatus: 'QUEUED',
            errorMessage: classified.message,
          },
        });
        return {
          success: false,
          status: 'DEFERRED',
          error: classified.message,
          classifiedError: classified,
        };
      }

      if (classified.authFailure) {
        // Find active mailbox used or preferred and mark ERROR
        const targetMailboxId = options?.mailboxOverride?.id || emailRecord.mailboxId;
        if (targetMailboxId) {
          this.closeMailboxPool(targetMailboxId);
          await prisma.mailbox.updateMany({
            where: { id: targetMailboxId, userId },
            data: {
              status: MailboxStatus.ERROR,
              lastError: `SMTP authentication failed: ${classified.message}`,
            },
          });
        }

        if (options?.fromQueueWorker) {
          await prisma.generatedEmail.updateMany({
            where: { id: generatedEmailId, userId, status: 'SENDING' },
            data: {
              status: 'QUEUED',
              approvalStatus: 'QUEUED',
              errorMessage: `Mailbox auth error: ${classified.message}`,
            },
          });
          return {
            success: false,
            status: 'DEFERRED',
            error: classified.message,
            classifiedError: classified,
          };
        }
      }

      // Permanent failure (or non-worker single send failure)
      await prisma.sentEmail.create({
        data: {
          userId,
          campaignId: emailRecord.campaignId,
          recipientId: emailRecord.recipientId,
          mailboxId: options?.mailboxOverride?.id || emailRecord.mailboxId || null,
          subject: emailRecord.subject,
          status: 'FAILED',
          errorMessage: classified.message,
        },
      });

      await prisma.generatedEmail.update({
        where: { id: generatedEmailId },
        data: {
          status: 'FAILED',
          approvalStatus: 'FAILED',
          errorMessage: classified.message,
        },
      });

      if (classified.addToSuppression) {
        const normalizedEmail = emailRecord.recipient.email.trim().toLowerCase();
        await prisma.suppressionEntry.upsert({
          where: { userId_email: { userId, email: normalizedEmail } },
          create: { userId, email: normalizedEmail, reason: 'BOUNCE' },
          update: { reason: 'BOUNCE' },
        });
        await prisma.recipient.updateMany({
          where: { id: emailRecord.recipientId, userId },
          data: { status: 'BOUNCED' },
        });
        await prisma.followUp.updateMany({
          where: {
            userId,
            recipientId: emailRecord.recipientId,
            status: { in: ['SCHEDULED', 'QUEUED'] },
          },
          data: { status: 'CANCELLED', cancelReason: 'BOUNCED' },
        });
      }

      return {
        success: false,
        status: 'FAILED',
        error: classified.message,
        classifiedError: classified,
      };
    }
  }
}

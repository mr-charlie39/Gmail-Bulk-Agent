import { prisma } from '../config/db';
import { EmailQueueService } from './emailQueue.service';
import { logger } from '../utils/logger';
import { logAudit } from '../utils/auditLogger';
import { AppError } from '../utils/appError';
import { escapeHtmlText, stripHeaderControlChars } from '../utils/bulkComposer';

const APPROVABLE_STATUSES = ['PENDING_APPROVAL', 'DRAFT', 'QUALITY_CHECKED'];

export class EmailApprovalService {
  /**
   * Retrieves pending emails requiring human review for the authenticated user
   */
  public static async getPendingApproval(userId: string) {
    const list = await prisma.generatedEmail.findMany({
      where: {
        userId,
        OR: [
          { approvalStatus: { in: APPROVABLE_STATUSES } },
          { status: { in: APPROVABLE_STATUSES } },
        ],
        NOT: {
          approvalStatus: {
            in: ['APPROVED', 'QUEUED', 'SENDING', 'SMTP_ACCEPTED', 'SENT', 'REJECTED', 'FAILED'],
          },
        },
      },
      include: {
        recipient: true,
        campaign: true,
        attachments: { include: { attachment: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return list.map((item) => ({
      ...item,
      bodyText: item.body || '',
    }));
  }

  /**
   * Retrieves full approval & send queue (including APPROVED, QUEUED, SENDING, SMTP_ACCEPTED, FAILED)
   * optionally filtered by campaignId.
   */
  public static async getQueue(userId: string, campaignId?: string) {
    const where: Record<string, any> = { userId };
    if (campaignId) where.campaignId = campaignId;

    const list = await prisma.generatedEmail.findMany({
      where,
      include: {
        recipient: true,
        campaign: true,
        attachments: { include: { attachment: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    return list.map((item) => ({
      ...item,
      bodyText: item.body || '',
    }));
  }

  /**
   * Update draft content (subject or body) before approving
   */
  public static async updateDraft(
    emailId: string,
    userId: string,
    updates: { subject?: string; bodyText?: string; bodyHtml?: string }
  ) {
    const email = await prisma.generatedEmail.findUnique({
      where: { id: emailId },
    });

    if (!email || email.userId !== userId) {
      throw new AppError('Email draft not found or unauthorized access.', 404, 'TENANT_VIOLATION');
    }

    if (
      email.status === 'SENT' ||
      email.status === 'SMTP_ACCEPTED' ||
      email.status === 'QUEUED' ||
      email.status === 'SENDING'
    ) {
      throw new AppError(
        'Cannot edit an email that is queued, sending, or already accepted by mail server.',
        400,
        'VALIDATION_ERROR'
      );
    }

    const newSubject =
      updates.subject !== undefined ? stripHeaderControlChars(updates.subject) : email.subject;
    const newBody = updates.bodyText !== undefined ? updates.bodyText : email.body;
    const newHtml =
      updates.bodyHtml !== undefined
        ? updates.bodyHtml
        : `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.6; color: #222222;"><p>${escapeHtmlText(newBody)
            .replace(/\r\n/g, '\n')
            .replace(/\n\n+/g, '</p><p>')
            .replace(/\n/g, '<br/>')}</p></div>`;

    const updated = await prisma.generatedEmail.update({
      where: { id: emailId },
      data: {
        subject: newSubject,
        body: newBody,
        bodyHtml: newHtml,
        editedManually: true,
        approvalStatus: 'PENDING_APPROVAL',
        status: 'PENDING_APPROVAL',
      },
      include: {
        recipient: true,
        campaign: true,
        attachments: { include: { attachment: true } },
      },
    });

    return {
      ...updated,
      bodyText: updated.body,
    };
  }

  /**
   * Approve a single draft. Optionally enqueue for sending if requested.
   */
  public static async approveEmail(
    emailId: string,
    userId: string,
    options: { sendImmediately?: boolean } = {}
  ) {
    const email = await prisma.generatedEmail.findUnique({
      where: { id: emailId },
    });

    if (!email || email.userId !== userId) {
      throw new AppError('Email draft not found or unauthorized access.', 404, 'TENANT_VIOLATION');
    }

    if (['QUEUED', 'SENDING', 'SMTP_ACCEPTED', 'SENT'].includes(email.status)) {
      throw new AppError(`Email is already in state "${email.status}".`, 400, 'VALIDATION_ERROR');
    }

    const updated = await prisma.generatedEmail.update({
      where: { id: emailId },
      data: {
        status: 'APPROVED',
        approvalStatus: 'APPROVED',
        approvedAt: new Date(),
      },
    });

    await logAudit({
      actorUserId: userId,
      action: 'EMAIL_APPROVED',
      targetUserId: userId,
      metadata: { generatedEmailId: emailId, sendImmediately: Boolean(options.sendImmediately) },
    });

    logger.info(`Email ${emailId} approved by user ${userId}.`);

    if (options.sendImmediately) {
      const enqueueResult = await EmailQueueService.enqueueApprovedEmails(userId, [emailId]);
      return {
        ...updated,
        bodyText: updated.body,
        status: enqueueResult.queuedCount > 0 ? 'QUEUED' : updated.status,
        queued: enqueueResult.queuedCount > 0,
        enqueueResult,
      };
    }

    return {
      ...updated,
      bodyText: updated.body,
      queued: false,
    };
  }

  /**
   * Reject a draft with reason
   */
  public static async rejectEmail(emailId: string, userId: string, reason?: string) {
    const email = await prisma.generatedEmail.findUnique({
      where: { id: emailId },
    });

    if (!email || email.userId !== userId) {
      throw new AppError('Email draft not found or unauthorized access.', 404, 'TENANT_VIOLATION');
    }

    const updated = await prisma.generatedEmail.update({
      where: { id: emailId },
      data: {
        status: 'REJECTED',
        approvalStatus: 'REJECTED',
        rejectionReason: reason || 'Rejected by user',
      },
    });

    await logAudit({
      actorUserId: userId,
      action: 'EMAIL_REJECTED',
      targetUserId: userId,
      metadata: { generatedEmailId: emailId, reason },
    });

    return {
      ...updated,
      bodyText: updated.body,
    };
  }

  /**
   * Retry a FAILED email by returning it to APPROVED and re-enqueueing it.
   */
  public static async retryFailedEmail(emailId: string, userId: string) {
    const email = await prisma.generatedEmail.findUnique({
      where: { id: emailId },
    });

    if (!email || email.userId !== userId) {
      throw new AppError('Email not found or unauthorized access.', 404, 'TENANT_VIOLATION');
    }

    const isStaleSending =
      email.status === 'SENDING' &&
      (!email.sendingStartedAt || Date.now() - email.sendingStartedAt.getTime() > 2 * 60 * 1000);

    if (email.status !== 'FAILED' && !isStaleSending) {
      throw new AppError(
        `Only FAILED or stale SENDING emails can be retried (current: ${email.status}).`,
        400,
        'VALIDATION_ERROR'
      );
    }

    await prisma.generatedEmail.update({
      where: { id: emailId },
      data: {
        status: 'APPROVED',
        approvalStatus: 'APPROVED',
        errorMessage: null,
      },
    });

    const enqueueResult = await EmailQueueService.enqueueApprovedEmails(userId, [emailId]);
    return {
      success: enqueueResult.queuedCount > 0,
      status: enqueueResult.queuedCount > 0 ? 'QUEUED' : 'APPROVED',
      enqueueResult,
    };
  }

  /**
   * Batch approve multiple drafts for a user and optionally enqueue them immediately.
   */
  public static async batchApprove(
    emailIds: string[],
    userId: string,
    options: { sendImmediately?: boolean } = {}
  ) {
    const uniqueIds = Array.from(new Set(emailIds.filter((id) => typeof id === 'string' && id.trim())));
    if (uniqueIds.length === 0) {
      return {
        totalRequested: 0,
        approvedCount: 0,
        queuedCount: 0,
        skippedCount: 0,
        queuedIds: [],
      };
    }

    const eligible = await prisma.generatedEmail.findMany({
      where: {
        id: { in: uniqueIds },
        userId,
        status: { in: APPROVABLE_STATUSES },
      },
      select: { id: true },
    });

    const eligibleIds = eligible.map((e) => e.id);
    if (eligibleIds.length === 0) {
      return {
        totalRequested: uniqueIds.length,
        approvedCount: 0,
        queuedCount: 0,
        skippedCount: uniqueIds.length,
        queuedIds: [],
      };
    }

    const approvedAt = new Date();
    const approveRes = await prisma.generatedEmail.updateMany({
      where: {
        id: { in: eligibleIds },
        userId,
        status: { in: APPROVABLE_STATUSES },
      },
      data: {
        status: 'APPROVED',
        approvalStatus: 'APPROVED',
        approvedAt,
      },
    });

    await logAudit({
      actorUserId: userId,
      action: 'EMAILS_BATCH_APPROVED',
      targetUserId: userId,
      metadata: {
        count: approveRes.count,
        sendImmediately: Boolean(options.sendImmediately),
      },
    });

    if (options.sendImmediately) {
      const enqueueResult = await EmailQueueService.enqueueApprovedEmails(userId, eligibleIds);
      return {
        ...enqueueResult,
        totalRequested: uniqueIds.length,
        approvedCount: approveRes.count,
      };
    }

    return {
      totalRequested: uniqueIds.length,
      approvedCount: approveRes.count,
      queuedCount: 0,
      skippedCount: uniqueIds.length - approveRes.count,
      queuedIds: [],
    };
  }
}

import PgBoss from 'pg-boss';
import { MailboxStatus } from '@prisma/client';
import { prisma } from '../config/db';
import { env } from '../config/env';
import {
  MailSenderService,
  SendMessageOptions,
} from './mailSender.service';
import { classifySmtpError } from '../utils/smtpErrorClassifier';
import { AppError } from '../utils/appError';
import { computeEffectiveDailyLimit, computeRollingWindowUsage } from '../utils/mailboxPacing';
import { logger } from '../utils/logger';
import { logAudit } from '../utils/auditLogger';

export const EMAIL_SEND_QUEUE = 'email-send';
export const IMAP_POLL_QUEUE = 'imap-poll';
export const MAX_SEND_ATTEMPTS = 5;

export type EmailQueueJobData =
  | {
      kind?: 'EMAIL';
      generatedEmailId: string;
      userId: string;
      attempt?: number;
      deferCount?: number;
    }
  | {
      kind: 'FOLLOW_UP';
      followUpId: string;
      userId: string;
      attempt?: number;
      deferCount?: number;
    };

/**
 * pg-boss uses advisory locks and LISTEN/NOTIFY-style session features or multi-statement
 * polling queries that require a direct PostgreSQL connection (not a PgBouncer transaction pooler).
 * Set QUEUE_DATABASE_URL to the direct connection string when DATABASE_URL uses a pooler.
 */
export function getQueueDatabaseUrl(): string {
  return env.QUEUE_DATABASE_URL || env.DATABASE_URL;
}

let bossInstance: PgBoss | null = null;
let bossStartPromise: Promise<PgBoss> | null = null;
let queuesInitialized = false;

export async function getPgBoss(): Promise<PgBoss> {
  if (bossInstance && queuesInitialized) {
    return bossInstance;
  }
  if (bossStartPromise) {
    return bossStartPromise;
  }

  bossStartPromise = (async () => {
    const connectionString = getQueueConnectionStringWithWarning();
    const boss = new PgBoss({
      connectionString,
      retryLimit: 0, // We manage bounded exponential retries & pacing delays explicitly
    });

    boss.on('error', (err) => {
      logger.error('pg-boss error:', err);
    });

    await boss.start();
    await boss.createQueue(EMAIL_SEND_QUEUE);
    await boss.createQueue(IMAP_POLL_QUEUE);

    bossInstance = boss;
    queuesInitialized = true;
    return boss;
  })();

  try {
    return await bossStartPromise;
  } catch (err) {
    bossStartPromise = null;
    bossInstance = null;
    queuesInitialized = false;
    throw err;
  }
}

function getQueueConnectionStringWithWarning(): string {
  const url = getQueueDatabaseUrl();
  if (!env.QUEUE_DATABASE_URL && /pooler|6543|pgbouncer=true/i.test(url)) {
    logger.warn(
      'QUEUE_DATABASE_URL is not set and DATABASE_URL appears to use a transaction pooler. pg-boss requires a direct Postgres connection string.'
    );
  }
  return url;
}

export interface JobSchedulerAdapter {
  sendAfter(
    queueName: string,
    data: EmailQueueJobData,
    options: PgBoss.SendOptions,
    delaySecondsOrDate: number | Date
  ): Promise<string | null>;
}

export function computeRetryBackoffSeconds(attempt: number): number {
  const clamped = Math.max(1, attempt);
  return Math.min(3600, 30 * Math.pow(2, clamped - 1));
}

export interface EnqueueResult {
  totalRequested: number;
  queuedCount: number;
  skippedCount: number;
  queuedIds: string[];
  skippedIds: string[];
}

export class EmailQueueService {
  /**
   * Atomically transitions APPROVED emails -> QUEUED and inserts pg-boss jobs
   * with singletonKey = generatedEmailId so concurrent requests never double-send.
   */
  public static async enqueueApprovedEmails(
    userId: string,
    rawEmailIds: string[],
    bossOverride?: PgBoss
  ): Promise<EnqueueResult> {
    const emailIds = Array.from(new Set(rawEmailIds.filter((id) => typeof id === 'string' && id.trim())));
    if (emailIds.length === 0) {
      return {
        totalRequested: 0,
        queuedCount: 0,
        skippedCount: 0,
        queuedIds: [],
        skippedIds: [],
      };
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError(
        'Account Deactivated: Inactive accounts cannot queue emails.',
        403,
        'ACCOUNT_INACTIVE'
      );
    }

    const mailboxes = await prisma.mailbox.findMany({
      where: { userId },
      select: { id: true, status: true },
    });
    if (mailboxes.length === 0) {
      throw new AppError(
        'No SMTP mailbox configured. Add and verify a mailbox in Mailboxes before sending.',
        400,
        'MAILBOX_NOT_CONNECTED'
      );
    }
    if (!mailboxes.some((m) => m.status === 'ACTIVE')) {
      throw new AppError(
        'All configured mailboxes are paused or in ERROR state. Resume or re-verify a mailbox in Mailboxes.',
        400,
        'MAILBOX_NOT_CONNECTED'
      );
    }

    const candidates = await prisma.generatedEmail.findMany({
      where: {
        id: { in: emailIds },
        userId,
        status: 'APPROVED',
      },
      select: { id: true },
    });

    if (candidates.length === 0) {
      return {
        totalRequested: emailIds.length,
        queuedCount: 0,
        skippedCount: emailIds.length,
        queuedIds: [],
        skippedIds: emailIds,
      };
    }

    const candidateIds = candidates.map((c) => c.id);
    const queuedAt = new Date();

    const claimed = await prisma.generatedEmail.updateMany({
      where: {
        id: { in: candidateIds },
        userId,
        status: 'APPROVED',
      },
      data: {
        status: 'QUEUED',
        approvalStatus: 'QUEUED',
        queuedAt,
        errorMessage: null,
      },
    });

    let claimedIds: string[];
    if (claimed.count === candidateIds.length) {
      claimedIds = candidateIds;
    } else if (claimed.count === 0) {
      claimedIds = [];
    } else {
      const rows = await prisma.generatedEmail.findMany({
        where: {
          id: { in: candidateIds },
          userId,
          status: 'QUEUED',
          queuedAt,
        },
        select: { id: true },
      });
      claimedIds = rows.map((r) => r.id);
    }

    if (claimedIds.length > 0) {
      const boss = bossOverride || (await getPgBoss());
      const jobs: PgBoss.JobInsert<EmailQueueJobData>[] = claimedIds.map((generatedEmailId) => ({
        name: EMAIL_SEND_QUEUE,
        data: {
          kind: 'EMAIL',
          generatedEmailId,
          userId,
          attempt: 1,
          deferCount: 0,
        },
        singletonKey: generatedEmailId,
      }));
      await boss.insert(jobs);

      await logAudit({
        actorUserId: userId,
        action: 'EMAILS_QUEUED',
        targetUserId: userId,
        metadata: {
          count: claimedIds.length,
          generatedEmailIds: claimedIds.slice(0, 25),
        },
      });
    }

    const claimedSet = new Set(claimedIds);
    const skippedIds = emailIds.filter((id) => !claimedSet.has(id));

    return {
      totalRequested: emailIds.length,
      queuedCount: claimedIds.length,
      skippedCount: skippedIds.length,
      queuedIds: claimedIds,
      skippedIds,
    };
  }

  public static async getSendReadiness(userId: string) {
    const [mailboxes, approvedCount, queuedCount] = await Promise.all([
      prisma.mailbox.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.generatedEmail.count({
        where: { userId, status: 'APPROVED' },
      }),
      prisma.generatedEmail.count({
        where: { userId, status: { in: ['QUEUED', 'SENDING'] } },
      }),
    ]);

    const now = new Date();
    const activeMailboxes = mailboxes.filter((m) => m.status === MailboxStatus.ACTIVE);
    const errorMailboxes = mailboxes.filter((m) => m.status === MailboxStatus.ERROR);

    let dailyCapRemaining = 0;
    for (const mb of activeMailboxes) {
      const rolling = computeRollingWindowUsage(mb.sentToday, mb.windowStartedAt, now);
      const effectiveLimit = computeEffectiveDailyLimit({
        dailyLimit: mb.dailyLimit,
        gradualRampEnabled: mb.gradualRampEnabled,
        rampStepPerDay: mb.rampStepPerDay,
        createdAt: mb.createdAt,
        now,
      });
      dailyCapRemaining += Math.max(0, effectiveLimit - rolling.sentToday);
    }

    const mailboxConnected = mailboxes.length > 0;
    const healthy = activeMailboxes.length > 0;
    const ready = healthy && dailyCapRemaining > 0;

    let code: string | null = null;
    let reason: string | null = null;
    if (!mailboxConnected) {
      code = 'MAILBOX_NOT_CONNECTED';
      reason = 'No SMTP mailbox is connected. Add and verify a mailbox in Mailboxes.';
    } else if (!healthy) {
      code = errorMailboxes.length > 0 ? 'MAILBOX_ERROR' : 'MAILBOX_NOT_CONNECTED';
      reason =
        errorMailboxes[0]?.lastError ||
        'All configured mailboxes are paused or need verification in Mailboxes.';
    } else if (dailyCapRemaining <= 0) {
      code = 'DAILY_CAP_REACHED';
      reason = 'All active mailboxes have reached their 24-hour sending limit.';
    }

    const primary = activeMailboxes[0] || mailboxes[0] || null;

    return {
      ready,
      mailboxConnected,
      healthy,
      activeMailboxCount: activeMailboxes.length,
      totalMailboxCount: mailboxes.length,
      primaryMailbox: primary
        ? {
            id: primary.id,
            label: primary.label,
            fromEmail: primary.fromEmail,
            status: primary.status,
          }
        : null,
      dailyCapRemaining,
      approvedCount,
      queuedCount,
      code,
      reason,
    };
  }

  /**
   * Claims up to `batchSize` (max 5) QUEUED emails for a user and dispatches them
   * sequentially through MailSenderService. Works alongside pg-boss worker or standalone
   * in serverless/single-process mode.
   */
  public static async recoverStaleSendingEmails(
    userId?: string,
    staleAfterMs = 2 * 60 * 1000
  ): Promise<number> {
    const cutoff = new Date(Date.now() - staleAfterMs);
    const res = await prisma.generatedEmail.updateMany({
      where: {
        ...(userId ? { userId } : {}),
        status: 'SENDING',
        OR: [{ sendingStartedAt: { lt: cutoff } }, { sendingStartedAt: null }],
      },
      data: {
        status: 'QUEUED',
        approvalStatus: 'QUEUED',
        queuedAt: new Date(),
        errorMessage: 'Recovered from interrupted send attempt.',
      },
    });
    if (res.count > 0) {
      logger.warn(`Recovered ${res.count} stale SENDING email(s) back to QUEUED.`);
    }
    return res.count;
  }

  public static async processQueuedBatchForUser(
    userId: string,
    batchSize = 5,
    sendOptions?: SendMessageOptions
  ): Promise<{
    processed: number;
    sent: number;
    failed: number;
    deferred: number;
    remainingQueued: number;
    results: Array<{ emailId: string; status: string; error?: string }>;
  }> {
    await this.recoverStaleSendingEmails(userId);
    const safeLimit = Math.min(5, Math.max(1, batchSize));
    const queued = await prisma.generatedEmail.findMany({
      where: { userId, status: 'QUEUED' },
      orderBy: [{ queuedAt: 'asc' }, { createdAt: 'asc' }],
      take: safeLimit,
      select: { id: true },
    });

    let sent = 0;
    let failed = 0;
    let deferred = 0;
    const results: Array<{ emailId: string; status: string; error?: string }> = [];

    for (let i = 0; i < queued.length; i += 1) {
      const emailId = queued[i].id;
      try {
        const res = await MailSenderService.sendApprovedEmail(emailId, userId, {
          ...sendOptions,
          fromQueueWorker: true,
        });
        if (res.success) {
          sent += 1;
          results.push({ emailId, status: 'SMTP_ACCEPTED' });
        } else if (res.status === 'DEFERRED') {
          deferred += 1;
          results.push({ emailId, status: 'DEFERRED', error: res.error });
        } else {
          failed += 1;
          results.push({ emailId, status: 'FAILED', error: res.error });
        }
      } catch (err: any) {
        // Concurrent claim or guardrail error
        if (err?.message?.startsWith('Concurrent Send Blocked:')) {
          continue;
        }
        failed += 1;
        results.push({ emailId, status: 'FAILED', error: err?.message });
      }
    }

    const remainingQueued = await prisma.generatedEmail.count({
      where: { userId, status: 'QUEUED' },
    });

    return {
      processed: results.length,
      sent,
      failed,
      deferred,
      remainingQueued,
      results,
    };
  }

  public static async enqueueCampaignApprovedEmails(
    userId: string,
    campaignId: string,
    bossOverride?: PgBoss
  ): Promise<EnqueueResult> {
    const campaign = await prisma.campaign.findFirst({
      where: { id: campaignId, userId },
      select: { id: true },
    });

    if (!campaign) {
      const err: any = new Error('Tenant Violation: Campaign not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    const approvedEmails = await prisma.generatedEmail.findMany({
      where: {
        campaignId,
        userId,
        status: 'APPROVED',
      },
      select: { id: true },
    });

    if (approvedEmails.length === 0) {
      return {
        totalRequested: 0,
        queuedCount: 0,
        skippedCount: 0,
        queuedIds: [],
        skippedIds: [],
      };
    }

    return this.enqueueApprovedEmails(
      userId,
      approvedEmails.map((e) => e.id),
      bossOverride
    );
  }

  public static async enqueueFollowUpJob(
    followUpId: string,
    userId: string,
    scheduledAt: Date,
    bossOverride?: PgBoss
  ): Promise<string | null> {
    const boss = bossOverride || (await getPgBoss());
    return boss.sendAfter(
      EMAIL_SEND_QUEUE,
      {
        kind: 'FOLLOW_UP',
        followUpId,
        userId,
        attempt: 1,
        deferCount: 0,
      },
      {
        singletonKey: `followup:${followUpId}`,
      },
      scheduledAt
    );
  }

  public static async getProgressSummary(userId: string, campaignId?: string) {
    const where: Record<string, any> = { userId };
    if (campaignId) {
      const campaign = await prisma.campaign.findFirst({
        where: { id: campaignId, userId },
        select: { id: true },
      });
      if (!campaign) {
        const err: any = new Error('Campaign not found or unauthorized access.');
        err.statusCode = 404;
        throw err;
      }
      where.campaignId = campaignId;
    }

    const [groupedGenerated, groupedSent, followUpCounts] = await Promise.all([
      prisma.generatedEmail.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      prisma.sentEmail.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      prisma.followUp.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
    ]);

    const statusCounts: Record<string, number> = {
      DRAFT: 0,
      QUALITY_CHECKED: 0,
      PENDING_APPROVAL: 0,
      APPROVED: 0,
      QUEUED: 0,
      SENDING: 0,
      SMTP_ACCEPTED: 0,
      FAILED: 0,
      BOUNCED: 0,
      REPLIED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };

    for (const row of groupedGenerated) {
      statusCounts[row.status] = (statusCounts[row.status] || 0) + row._count._all;
    }

    const sentCounts: Record<string, number> = {
      SMTP_ACCEPTED: 0,
      BOUNCED: 0,
      REPLIED: 0,
      FAILED: 0,
    };
    for (const row of groupedSent) {
      sentCounts[row.status] = (sentCounts[row.status] || 0) + row._count._all;
    }

    const followUps: Record<string, number> = {
      SCHEDULED: 0,
      QUEUED: 0,
      SENT: 0,
      CANCELLED: 0,
      FAILED: 0,
    };
    for (const row of groupedFollowUps(followUpCounts)) {
      followUps[row.status] = row.count;
    }

    const totalGenerated = Object.values(statusCounts).reduce((a, b) => a + b, 0);
    const inFlight = statusCounts.QUEUED + statusCounts.SENDING;

    return {
      campaignId: campaignId || null,
      totalGenerated,
      inFlight,
      completed: statusCounts.SMTP_ACCEPTED + statusCounts.BOUNCED + statusCounts.REPLIED,
      statusCounts,
      sentCounts,
      followUps,
    };
  }

  /**
   * Single shared worker function used by both the always-on worker (Option A)
   * and any future cron/tick wrapper (Option B).
   */
  public static async processJob(
    jobData: EmailQueueJobData,
    scheduler: JobSchedulerAdapter,
    sendOptions?: SendMessageOptions
  ): Promise<{ outcome: 'SENT' | 'DEFERRED' | 'RETRY_SCHEDULED' | 'FAILED' | 'SKIPPED'; detail?: string }> {
    if (jobData.kind === 'FOLLOW_UP') {
      return this.processFollowUpJob(jobData, scheduler, sendOptions);
    }

    const { generatedEmailId, userId } = jobData;
    const attempt = jobData.attempt || 1;
    const deferCount = jobData.deferCount || 0;

    const emailRecord = await prisma.generatedEmail.findUnique({
      where: { id: generatedEmailId },
      include: {
        recipient: true,
        user: { select: { id: true, status: true } },
      },
    });

    if (!emailRecord || emailRecord.userId !== userId) {
      return { outcome: 'SKIPPED', detail: 'GeneratedEmail not found or tenant mismatch' };
    }

    if (emailRecord.user.status !== 'ACTIVE') {
      return { outcome: 'SKIPPED', detail: 'User account inactive' };
    }

    if (emailRecord.status !== 'QUEUED' && emailRecord.status !== 'APPROVED') {
      return { outcome: 'SKIPPED', detail: `Already in terminal/active state: ${emailRecord.status}` };
    }

    // Select eligible ACTIVE mailbox respecting daily cap, send window, and nextSendAt pacing
    const selection = await MailSenderService.selectEligibleMailbox(userId, emailRecord.mailboxId);
    if (!selection.mailbox) {
      const delaySec = Math.max(5, selection.retryDelaySeconds || 60);
      await scheduler.sendAfter(
        EMAIL_SEND_QUEUE,
        {
          kind: 'EMAIL',
          generatedEmailId,
          userId,
          attempt,
          deferCount: deferCount + 1,
        },
        {
          singletonKey: `${generatedEmailId}:defer:${deferCount + 1}`,
        },
        delaySec
      );
      return { outcome: 'DEFERRED', detail: `${selection.reason} (retry in ${delaySec}s)` };
    }

    let result;
    try {
      result = await MailSenderService.sendApprovedEmail(generatedEmailId, userId, {
        ...sendOptions,
        mailboxOverride: selection.mailbox,
        fromQueueWorker: true,
      });
    } catch (err: any) {
      if (err instanceof AppError && (err.code === 'CONCURRENT_SEND' || err.code === 'NOT_APPROVED')) {
        return { outcome: 'SKIPPED', detail: err.message };
      }
      throw err;
    }

    if (result.success) {
      return { outcome: 'SENT', detail: result.messageId };
    }

    if (result.status === 'DEFERRED') {
      if (result.classifiedError?.authFailure) {
        // Mailbox was marked ERROR; re-delay so another active mailbox (or re-verified one) can handle it
        const delaySec = 300;
        await scheduler.sendAfter(
          EMAIL_SEND_QUEUE,
          {
            kind: 'EMAIL',
            generatedEmailId,
            userId,
            attempt,
            deferCount: deferCount + 1,
          },
          {
            singletonKey: `${generatedEmailId}:authdefer:${deferCount + 1}`,
          },
          delaySec
        );
        return { outcome: 'DEFERRED', detail: 'Mailbox auth failure; mailbox marked ERROR and job delayed' };
      }

      if (result.classifiedError?.retryable) {
        if (attempt < MAX_SEND_ATTEMPTS) {
          const backoffSec = computeRetryBackoffSeconds(attempt);
          await scheduler.sendAfter(
            EMAIL_SEND_QUEUE,
            {
              kind: 'EMAIL',
              generatedEmailId,
              userId,
              attempt: attempt + 1,
              deferCount,
            },
            {
              singletonKey: `${generatedEmailId}:retry:${attempt + 1}`,
            },
            backoffSec
          );
          return {
            outcome: 'RETRY_SCHEDULED',
            detail: `Attempt ${attempt}/${MAX_SEND_ATTEMPTS} failed (${result.error}); retry in ${backoffSec}s`,
          };
        }

        // Max 5 attempts exhausted -> mark FAILED permanently
        const finalMsg = `Failed after ${MAX_SEND_ATTEMPTS} attempts: ${result.error || 'SMTP transient error'}`;
        await prisma.sentEmail.create({
          data: {
            userId,
            campaignId: emailRecord.campaignId,
            recipientId: emailRecord.recipientId,
            mailboxId: selection.mailbox.id,
            subject: emailRecord.subject,
            status: 'FAILED',
            errorMessage: finalMsg,
          },
        });
        await prisma.generatedEmail.update({
          where: { id: generatedEmailId },
          data: {
            status: 'FAILED',
            approvalStatus: 'FAILED',
            errorMessage: finalMsg,
          },
        });
        return { outcome: 'FAILED', detail: finalMsg };
      }

      // No mailbox available due to race condition during sendApprovedEmail
      const delaySec = 60;
      await scheduler.sendAfter(
        EMAIL_SEND_QUEUE,
        {
          kind: 'EMAIL',
          generatedEmailId,
          userId,
          attempt,
          deferCount: deferCount + 1,
        },
        {
          singletonKey: `${generatedEmailId}:defer:${deferCount + 1}`,
        },
        delaySec
      );
      return { outcome: 'DEFERRED', detail: result.error };
    }

    return { outcome: 'FAILED', detail: result.error };
  }

  private static async processFollowUpJob(
    jobData: Extract<EmailQueueJobData, { kind: 'FOLLOW_UP' }>,
    scheduler: JobSchedulerAdapter,
    sendOptions?: SendMessageOptions
  ): Promise<{ outcome: 'SENT' | 'DEFERRED' | 'RETRY_SCHEDULED' | 'FAILED' | 'SKIPPED'; detail?: string }> {
    const { followUpId, userId } = jobData;
    const attempt = jobData.attempt || 1;
    const deferCount = jobData.deferCount || 0;

    const followUp = await prisma.followUp.findUnique({
      where: { id: followUpId },
      include: {
        recipient: true,
        campaign: true,
        user: { select: { id: true, status: true, fullName: true } },
      },
    });

    if (!followUp || followUp.userId !== userId) {
      return { outcome: 'SKIPPED', detail: 'FollowUp not found or tenant mismatch' };
    }

    if (followUp.status !== 'SCHEDULED' && followUp.status !== 'QUEUED') {
      return { outcome: 'SKIPPED', detail: `FollowUp already in status ${followUp.status}` };
    }

    if (followUp.user.status !== 'ACTIVE') {
      return { outcome: 'SKIPPED', detail: 'User account inactive' };
    }

    const normalizedEmail = followUp.recipient.email.trim().toLowerCase();

    // Cancel if recipient suppressed, bounced, unsubscribed, or replied
    const [suppressed, repliedOrBounced] = await Promise.all([
      prisma.suppressionEntry.findUnique({
        where: { userId_email: { userId, email: normalizedEmail } },
      }),
      prisma.sentEmail.findFirst({
        where: {
          userId,
          recipientId: followUp.recipientId,
          status: { in: ['REPLIED', 'BOUNCED'] },
        },
        orderBy: { sentAt: 'desc' },
      }),
    ]);

    if (suppressed || followUp.recipient.status === 'UNSUBSCRIBED') {
      await prisma.followUp.update({
        where: { id: followUpId },
        data: { status: 'CANCELLED', cancelReason: 'SUPPRESSED' },
      });
      return { outcome: 'SKIPPED', detail: 'Recipient suppressed/unsubscribed' };
    }

    if (followUp.recipient.status === 'BOUNCED' || repliedOrBounced?.status === 'BOUNCED') {
      await prisma.followUp.update({
        where: { id: followUpId },
        data: { status: 'CANCELLED', cancelReason: 'BOUNCED' },
      });
      return { outcome: 'SKIPPED', detail: 'Recipient bounced' };
    }

    if (repliedOrBounced?.status === 'REPLIED') {
      await prisma.followUp.update({
        where: { id: followUpId },
        data: { status: 'CANCELLED', cancelReason: 'REPLIED' },
      });
      return { outcome: 'SKIPPED', detail: 'Recipient already replied' };
    }

    // Look up original sent email for threading
    const priorSent = followUp.sentEmailId
      ? await prisma.sentEmail.findFirst({ where: { id: followUp.sentEmailId, userId } })
      : await prisma.sentEmail.findFirst({
          where: {
            userId,
            recipientId: followUp.recipientId,
            ...(followUp.campaignId ? { campaignId: followUp.campaignId } : {}),
            status: 'SMTP_ACCEPTED',
          },
          orderBy: { sentAt: 'desc' },
        });

    const selection = await MailSenderService.selectEligibleMailbox(userId, priorSent?.mailboxId);
    if (!selection.mailbox) {
      const delaySec = Math.max(10, selection.retryDelaySeconds || 60);
      await scheduler.sendAfter(
        EMAIL_SEND_QUEUE,
        {
          kind: 'FOLLOW_UP',
          followUpId,
          userId,
          attempt,
          deferCount: deferCount + 1,
        },
        {
          singletonKey: `followup:${followUpId}:defer:${deferCount + 1}`,
        },
        delaySec
      );
      return { outcome: 'DEFERRED', detail: `${selection.reason} (retry in ${delaySec}s)` };
    }

    const recipientGreeting = followUp.recipient.name
      ? `Hi ${followUp.recipient.name.split(' ')[0]},`
      : 'Hi,';
    const subject =
      followUp.subject ||
      (priorSent?.subject
        ? priorSent.subject.startsWith('Re:')
          ? priorSent.subject
          : `Re: ${priorSent.subject}`
        : 'Following up on my earlier note');
    const bodyText =
      followUp.body ||
      followUp.promptTemplate ||
      `${recipientGreeting}\n\nJust following up on my previous email to see if you had a chance to review it.\n\nBest,\n${followUp.user.fullName}`;

    try {
      const sentInfo = await MailSenderService.sendWithMailbox({
        mailbox: selection.mailbox,
        userId,
        to: normalizedEmail,
        subject,
        bodyText,
        recipientId: followUp.recipientId,
        campaignId: followUp.campaignId,
        fallbackSenderName: followUp.user.fullName,
        options: {
          ...sendOptions,
          inReplyTo: priorSent?.messageId || undefined,
          references: priorSent?.threadId || priorSent?.messageId || undefined,
        },
      });

      const now = new Date();
      await prisma.sentEmail.create({
        data: {
          userId,
          campaignId: followUp.campaignId,
          recipientId: followUp.recipientId,
          mailboxId: selection.mailbox.id,
          subject,
          messageId: sentInfo.messageId,
          threadId: priorSent?.threadId || sentInfo.threadId,
          status: 'SMTP_ACCEPTED',
          sentAt: now,
        },
      });

      await prisma.followUp.update({
        where: { id: followUpId },
        data: {
          status: 'SENT',
          sentAt: now,
          errorMessage: null,
        },
      });

      await logAudit({
        actorUserId: userId,
        action: 'FOLLOW_UP_SENT',
        targetUserId: userId,
        metadata: {
          followUpId,
          recipientId: followUp.recipientId,
          mailboxId: selection.mailbox.id,
          messageId: sentInfo.messageId,
        },
      });

      return { outcome: 'SENT', detail: sentInfo.messageId };
    } catch (err: any) {
      const classified = classifySmtpError(err);

      if (classified.authFailure) {
        MailSenderService.closeMailboxPool(selection.mailbox.id);
        await prisma.mailbox.updateMany({
          where: { id: selection.mailbox.id, userId },
          data: {
            status: MailboxStatus.ERROR,
            lastError: `SMTP authentication failed: ${classified.message}`,
          },
        });
      }

      if (classified.retryable && attempt < MAX_SEND_ATTEMPTS) {
        const backoffSec = computeRetryBackoffSeconds(attempt);
        await scheduler.sendAfter(
          EMAIL_SEND_QUEUE,
          {
            kind: 'FOLLOW_UP',
            followUpId,
            userId,
            attempt: attempt + 1,
            deferCount,
          },
          {
            singletonKey: `followup:${followUpId}:retry:${attempt + 1}`,
          },
          backoffSec
        );
        return { outcome: 'RETRY_SCHEDULED', detail: classified.message };
      }

      await prisma.followUp.update({
        where: { id: followUpId },
        data: {
          status: 'FAILED',
          errorMessage: classified.message,
        },
      });

      if (classified.addToSuppression) {
        await prisma.suppressionEntry.upsert({
          where: { userId_email: { userId, email: normalizedEmail } },
          create: { userId, email: normalizedEmail, reason: 'BOUNCE' },
          update: { reason: 'BOUNCE' },
        });
        await prisma.recipient.updateMany({
          where: { id: followUp.recipientId, userId },
          data: { status: 'BOUNCED' },
        });
      }

      return { outcome: 'FAILED', detail: classified.message };
    }
  }
}

function groupedFollowUps(rows: Array<{ status: string; _count: { _all: number } }>) {
  return rows.map((r) => ({ status: r.status, count: r._count._all }));
}

export async function startWorker(options?: {
  onImapPoll?: () => Promise<void>;
}): Promise<PgBoss> {
  await EmailQueueService.recoverStaleSendingEmails();
  const boss = await getPgBoss();

  await boss.work<EmailQueueJobData>(
    EMAIL_SEND_QUEUE,
    { batchSize: 1, pollingIntervalSeconds: 2 },
    async (jobs) => {
      for (const job of jobs) {
        try {
          const res = await EmailQueueService.processJob(job.data, boss);
          logger.info(`[Worker] Job ${job.id} (${job.data.kind || 'EMAIL'}) -> ${res.outcome}: ${res.detail || ''}`);
        } catch (err: any) {
          logger.error(`[Worker] Unhandled error in job ${job.id}:`, err);
          throw err;
        }
      }
    }
  );

  if (options?.onImapPoll) {
    const minutes = Math.max(1, Math.round(env.IMAP_POLL_INTERVAL_SECONDS / 60));
    const cron = minutes <= 1 ? '* * * * *' : `*/${Math.min(59, minutes)} * * * *`;
    await boss.schedule(IMAP_POLL_QUEUE, cron, {});
    await boss.work(
      IMAP_POLL_QUEUE,
      { batchSize: 1, pollingIntervalSeconds: 5 },
      async () => {
        await options.onImapPoll!();
      }
    );
  }

  logger.info('pg-boss worker started (queues: email-send, imap-poll).');
  return boss;
}

export async function stopWorker(): Promise<void> {
  try {
    if (bossInstance) {
      await bossInstance.stop({ graceful: true, timeout: 15000 });
      bossInstance = null;
      bossStartPromise = null;
      queuesInitialized = false;
    }
  } finally {
    MailSenderService.closeAllPools();
  }
}

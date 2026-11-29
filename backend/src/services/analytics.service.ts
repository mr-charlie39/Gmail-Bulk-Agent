import { prisma } from '../config/db';
import { computeEffectiveDailyLimit, computeRollingWindowUsage } from '../utils/mailboxPacing';

export class AnalyticsService {
  /**
   * User-specific workspace analytics (Strict Tenant Isolation)
   */
  public static async getOverview(userId: string) {
    const [
      totalGenerated,
      sent,
      queued,
      sending,
      pending,
      approved,
      rejected,
      failed,
      bounced,
      replied,
      totalRecipients,
      campaigns,
      mailboxes,
      recentActivity,
    ] = await Promise.all([
      prisma.generatedEmail.count({ where: { userId } }),
      prisma.sentEmail.count({ where: { userId, status: { in: ['SMTP_ACCEPTED', 'REPLIED', 'SENT'] } } }),
      prisma.generatedEmail.count({ where: { userId, status: 'QUEUED' } }),
      prisma.generatedEmail.count({ where: { userId, status: 'SENDING' } }),
      prisma.generatedEmail.count({
        where: { userId, approvalStatus: { in: ['PENDING_APPROVAL', 'DRAFT', 'QUALITY_CHECKED'] } },
      }),
      prisma.generatedEmail.count({ where: { userId, status: 'APPROVED' } }),
      prisma.generatedEmail.count({ where: { userId, approvalStatus: 'REJECTED' } }),
      prisma.sentEmail.count({ where: { userId, status: 'FAILED' } }),
      prisma.sentEmail.count({ where: { userId, status: 'BOUNCED' } }),
      prisma.sentEmail.count({ where: { userId, status: 'REPLIED' } }),
      prisma.recipient.count({ where: { userId } }),
      prisma.campaign.count({ where: { userId } }),
      prisma.mailbox.findMany({
        where: { userId },
        select: {
          id: true,
          label: true,
          fromEmail: true,
          status: true,
          dailyLimit: true,
          sentToday: true,
          windowStartedAt: true,
          gradualRampEnabled: true,
          rampStepPerDay: true,
          imapHost: true,
          lastVerifiedAt: true,
          lastError: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.sentEmail.findMany({
        where: { userId },
        include: { recipient: true, campaign: true },
        orderBy: { sentAt: 'desc' },
        take: 10,
      }),
    ]);

    const now = new Date();
    const mailboxSummaries = mailboxes.map((m) => {
      const rolling = computeRollingWindowUsage(m.sentToday, m.windowStartedAt, now);
      const effectiveDailyLimit = computeEffectiveDailyLimit({
        dailyLimit: m.dailyLimit,
        gradualRampEnabled: m.gradualRampEnabled,
        rampStepPerDay: m.rampStepPerDay,
        createdAt: m.createdAt,
        now,
      });
      return {
        id: m.id,
        label: m.label,
        fromEmail: m.fromEmail,
        status: m.status,
        sentToday: rolling.sentToday,
        dailyLimit: m.dailyLimit,
        effectiveDailyLimit,
        imapConfigured: Boolean(m.imapHost),
        lastVerifiedAt: m.lastVerifiedAt,
        lastError: m.lastError,
      };
    });

    const activeMailboxes = mailboxSummaries.filter((m) => m.status === 'ACTIVE');

    return {
      kpis: {
        totalEmails: totalGenerated,
        sent,
        queued,
        sending,
        pending,
        approved,
        rejected,
        failed,
        bounced,
        replied,
        totalRecipients,
        campaigns,
        approvalRate: totalGenerated > 0 ? Math.round(((sent + approved + queued) / totalGenerated) * 100) : 0,
      },
      mailboxSummary: {
        totalCount: mailboxSummaries.length,
        activeCount: activeMailboxes.length,
        imapConfiguredCount: mailboxSummaries.filter((m) => m.imapConfigured).length,
        totalSentToday: activeMailboxes.reduce((sum, m) => sum + m.sentToday, 0),
        totalDailyLimit: activeMailboxes.reduce((sum, m) => sum + m.effectiveDailyLimit, 0),
        mailboxes: mailboxSummaries,
      },
      recentActivity,
    };
  }
}

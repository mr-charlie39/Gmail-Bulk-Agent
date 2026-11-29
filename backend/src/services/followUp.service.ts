import { prisma } from '../config/db';
import { EmailQueueService } from './emailQueue.service';

export class FollowUpService {
  public static async list(userId: string, campaignId?: string) {
    const where: any = { userId };
    if (campaignId) where.campaignId = campaignId;

    return prisma.followUp.findMany({
      where,
      include: {
        recipient: true,
        campaign: true,
      },
      orderBy: { scheduledAt: 'asc' },
    });
  }

  public static async schedule(
    userId: string,
    data: {
      campaignId?: string;
      recipientId: string;
      generatedEmailId?: string;
      sentEmailId?: string;
      subject?: string;
      body?: string;
      promptTemplate?: string;
      delayDays: number;
    }
  ) {
    const recipient = await prisma.recipient.findUnique({
      where: { id: data.recipientId },
    });

    if (!recipient || recipient.userId !== userId) {
      const err: any = new Error('Tenant Violation: Recipient not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    if (recipient.status === 'UNSUBSCRIBED' || recipient.status === 'BOUNCED') {
      const err: any = new Error(
        `Cannot schedule follow-up for recipient with status ${recipient.status}.`
      );
      err.statusCode = 400;
      throw err;
    }

    const suppressed = await prisma.suppressionEntry.findUnique({
      where: {
        userId_email: {
          userId,
          email: recipient.email.trim().toLowerCase(),
        },
      },
    });
    if (suppressed) {
      const err: any = new Error(
        `Cannot schedule follow-up: recipient is suppressed (${suppressed.reason}).`
      );
      err.statusCode = 400;
      throw err;
    }

    if (data.campaignId) {
      const campaign = await prisma.campaign.findFirst({
        where: { id: data.campaignId, userId },
        select: { id: true },
      });
      if (!campaign) {
        const err: any = new Error('Campaign not found or unauthorized access.');
        err.statusCode = 404;
        throw err;
      }
    }

    const delayDays = Math.max(1, data.delayDays || 3);
    const scheduledAt = new Date(Date.now() + delayDays * 24 * 60 * 60 * 1000);

    const followUp = await prisma.followUp.create({
      data: {
        userId,
        campaignId: data.campaignId || null,
        recipientId: data.recipientId,
        generatedEmailId: data.generatedEmailId || null,
        sentEmailId: data.sentEmailId || null,
        subject: data.subject?.trim() || null,
        body: data.body?.trim() || null,
        promptTemplate: data.promptTemplate || null,
        delayDays,
        scheduledAt,
        status: 'SCHEDULED',
      },
    });

    await EmailQueueService.enqueueFollowUpJob(followUp.id, userId, scheduledAt);

    return followUp;
  }

  public static async cancelForRecipient(
    userId: string,
    recipientId: string,
    cancelReason: 'REPLIED' | 'BOUNCED' | 'SUPPRESSED' | 'MANUAL'
  ) {
    return prisma.followUp.updateMany({
      where: {
        userId,
        recipientId,
        status: { in: ['SCHEDULED', 'QUEUED'] },
      },
      data: {
        status: 'CANCELLED',
        cancelReason,
      },
    });
  }

  public static async cancel(id: string, userId: string) {
    return prisma.followUp.updateMany({
      where: { id, userId, status: { in: ['SCHEDULED', 'QUEUED'] } },
      data: { status: 'CANCELLED', cancelReason: 'MANUAL' },
    });
  }
}

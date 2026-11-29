import { prisma } from '../config/db';
import { ATTACHMENT_LIMITS } from '../config/attachmentConfig';
import { buildBulkSubject, normalizeConcern, renderBulkBody } from '../utils/bulkComposer';
import { AppError } from '../utils/appError';
import { logAudit } from '../utils/auditLogger';

export interface BulkCreateInput {
  clientRequestId: string;
  concern: string;
  bodyTemplate: string;
  recipientIds: string[];
  attachmentIds?: string[];
}

export class BulkComposerService {
  public static async bulkCreate(userId: string, input: BulkCreateInput) {
    const cleanConcern = normalizeConcern(input.concern);
    const uniqueRecipientIds = Array.from(new Set(input.recipientIds.filter(Boolean)));
    const uniqueAttachmentIds = Array.from(new Set((input.attachmentIds || []).filter(Boolean)));

    if (uniqueRecipientIds.length === 0) {
      throw new AppError('At least one recipient is required.', 400, 'VALIDATION_ERROR');
    }
    if (uniqueRecipientIds.length > 1000) {
      throw new AppError('Maximum 1,000 recipients per bulk-create call.', 400, 'VALIDATION_ERROR');
    }
    if (uniqueAttachmentIds.length > ATTACHMENT_LIMITS.maxFiles) {
      throw new AppError(
        `Maximum ${ATTACHMENT_LIMITS.maxFiles} attachments allowed.`,
        400,
        'VALIDATION_ERROR'
      );
    }

    // Idempotency check via (userId, clientRequestId)
    const existingCampaign = await prisma.campaign.findUnique({
      where: {
        userId_clientRequestId: {
          userId,
          clientRequestId: input.clientRequestId,
        },
      },
      include: {
        generatedEmails: {
          include: {
            recipient: true,
            attachments: { include: { attachment: true } },
          },
        },
      },
    });

    if (existingCampaign) {
      return {
        campaign: existingCampaign,
        createdCount: existingCampaign.generatedEmails.length,
        skippedSuppressed: [] as Array<{ id: string; email: string; reason: string }>,
        skippedMissingCompany: [] as Array<{ id: string; email: string }>,
        idempotentReplay: true,
      };
    }

    // Validate attachments belong to user & total size <= 10 MB
    if (uniqueAttachmentIds.length > 0) {
      const attachments = await prisma.attachment.findMany({
        where: { id: { in: uniqueAttachmentIds }, userId },
      });
      if (attachments.length !== uniqueAttachmentIds.length) {
        throw new AppError(
          'One or more attachments were not found or belong to another account.',
          400,
          'ATTACHMENT_MISSING'
        );
      }
      const totalBytes = attachments.reduce((sum, a) => sum + a.size, 0);
      if (totalBytes > ATTACHMENT_LIMITS.maxTotalBytes) {
        throw new AppError(
          `Total attachment size exceeds ${ATTACHMENT_LIMITS.maxTotalBytes} bytes.`,
          400,
          'VALIDATION_ERROR'
        );
      }
    }

    // Fetch tenant-scoped recipients and suppressions
    const [recipients, suppressions] = await Promise.all([
      prisma.recipient.findMany({
        where: { id: { in: uniqueRecipientIds }, userId },
      }),
      prisma.suppressionEntry.findMany({
        where: { userId },
        select: { email: true, reason: true },
      }),
    ]);

    if (recipients.length === 0) {
      throw new AppError('No matching recipients found in your workspace.', 404, 'NOT_FOUND');
    }

    const suppressionMap = new Map(
      suppressions.map((s) => [s.email.trim().toLowerCase(), s.reason])
    );

    const skippedSuppressed: Array<{ id: string; email: string; reason: string }> = [];
    const skippedMissingCompany: Array<{ id: string; email: string }> = [];
    const draftsToCreate: Array<{
      recipientId: string;
      subject: string;
      body: string;
      bodyHtml: string;
    }> = [];

    for (const r of recipients) {
      const normEmail = r.email.trim().toLowerCase();
      const suppReason = suppressionMap.get(normEmail);
      if (suppReason || r.status === 'UNSUBSCRIBED' || r.status === 'BOUNCED') {
        skippedSuppressed.push({
          id: r.id,
          email: r.email,
          reason: suppReason || r.status,
        });
        continue;
      }

      const company = (r.company || '').trim();
      if (!company) {
        skippedMissingCompany.push({ id: r.id, email: r.email });
        continue;
      }

      const subject = buildBulkSubject(cleanConcern, company);
      const { bodyText, bodyHtml } = renderBulkBody(input.bodyTemplate, company);
      draftsToCreate.push({
        recipientId: r.id,
        subject,
        body: bodyText,
        bodyHtml,
      });
    }

    if (draftsToCreate.length === 0) {
      throw new AppError(
        'No eligible recipients to create emails for (all selected were suppressed or missing a company name).',
        400,
        'VALIDATION_ERROR'
      );
    }

    const dateTag = new Date().toISOString().slice(0, 10);
    const campaignName = `${cleanConcern} - ${dateTag}`.slice(0, 140);

    const result = await prisma.$transaction(async (tx) => {
      const campaign = await tx.campaign.create({
        data: {
          userId,
          name: campaignName,
          concern: cleanConcern,
          bodyTemplate: input.bodyTemplate,
          clientRequestId: input.clientRequestId,
          status: 'ACTIVE',
          totalRecipients: draftsToCreate.length,
        },
      });

      const createdEmails = [];
      for (const draft of draftsToCreate) {
        const ge = await tx.generatedEmail.create({
          data: {
            userId,
            campaignId: campaign.id,
            recipientId: draft.recipientId,
            subject: draft.subject,
            body: draft.body,
            bodyHtml: draft.bodyHtml,
            status: 'PENDING_APPROVAL',
            approvalStatus: 'PENDING_APPROVAL',
            editedManually: false,
          },
        });
        if (uniqueAttachmentIds.length > 0) {
          await tx.emailAttachment.createMany({
            data: uniqueAttachmentIds.map((attachmentId) => ({
              generatedEmailId: ge.id,
              attachmentId,
            })),
          });
        }
        createdEmails.push(ge);
      }

      return { campaign, createdCount: createdEmails.length };
    });

    await logAudit({
      actorUserId: userId,
      action: 'EMAILS_BULK_CREATED',
      targetUserId: userId,
      metadata: {
        campaignId: result.campaign.id,
        clientRequestId: input.clientRequestId,
        createdCount: result.createdCount,
        skippedSuppressedCount: skippedSuppressed.length,
        skippedMissingCompanyCount: skippedMissingCompany.length,
        attachmentCount: uniqueAttachmentIds.length,
      },
    });

    return {
      campaign: result.campaign,
      createdCount: result.createdCount,
      skippedSuppressed,
      skippedMissingCompany,
      idempotentReplay: false,
    };
  }
}

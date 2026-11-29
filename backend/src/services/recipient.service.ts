import { prisma } from '../config/db';
import { logAudit } from '../utils/auditLogger';

export class RecipientService {
  public static async list(userId: string, search?: string, category?: string) {
    const where: any = { userId };
    if (category) where.category = category;
    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { company: { contains: search, mode: 'insensitive' } },
      ];
    }
    return prisma.recipient.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  public static async create(userId: string, data: any) {
    const recipient = await prisma.recipient.create({
      data: {
        userId,
        name: data.name || (data.firstName ? `${data.firstName} ${data.lastName || ''}`.trim() : null),
        email: data.email.trim().toLowerCase(),
        company: data.company || null,
        category: data.category || 'GENERAL',
        website: data.website || null,
        status: 'ACTIVE',
      },
    });

    await logAudit({
      actorUserId: userId,
      action: 'RECIPIENT_CREATED',
      targetUserId: userId,
      metadata: { recipientEmail: recipient.email, recipientId: recipient.id },
    });

    return recipient;
  }

  public static async batchCreate(userId: string, recipients: any[]) {
    const created = [];
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const r of recipients) {
      if (!r.email || typeof r.email !== 'string' || !r.email.includes('@')) {
        skippedCount++;
        continue;
      }
      const normalizedEmail = r.email.trim().toLowerCase();
      const normalizedName =
        (typeof r.name === 'string' ? r.name.trim() : '') ||
        (r.firstName ? `${r.firstName} ${r.lastName || ''}`.trim() : '') ||
        null;
      const normalizedCompany =
        typeof r.company === 'string' && r.company.trim().length > 0 ? r.company.trim() : null;

      try {
        const existing = await prisma.recipient.findUnique({
          where: { userId_email: { userId, email: normalizedEmail } },
          select: { id: true },
        });
        const item = await prisma.recipient.upsert({
          where: {
            userId_email: {
              userId,
              email: normalizedEmail,
            },
          },
          create: {
            userId,
            name: normalizedName,
            email: normalizedEmail,
            company: normalizedCompany,
            category: r.category || 'GENERAL',
            website: r.website || null,
            status: 'ACTIVE',
          },
          update: {
            name: normalizedName || undefined,
            company: normalizedCompany || undefined,
            category: r.category || undefined,
            website: r.website || undefined,
          },
        });
        if (existing) {
          updatedCount++;
        } else {
          createdCount++;
        }
        created.push(item);
      } catch (err) {
        skippedCount++;
      }
    }

    await logAudit({
      actorUserId: userId,
      action: 'RECIPIENTS_BATCH_IMPORTED',
      targetUserId: userId,
      metadata: { count: created.length, createdCount, updatedCount, skippedCount },
    });

    return {
      recipients: created,
      createdCount,
      updatedCount,
      skippedCount,
    };
  }

  public static async update(
    id: string,
    userId: string,
    data: { name?: string | null; company?: string | null; website?: string | null; category?: string }
  ) {
    const existing = await prisma.recipient.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      return null;
    }
    return prisma.recipient.update({
      where: { id },
      data: {
        name: data.name !== undefined ? data.name : existing.name,
        company: data.company !== undefined ? data.company : existing.company,
        website: data.website !== undefined ? data.website : existing.website,
        category: data.category !== undefined ? data.category : existing.category,
      },
    });
  }

  public static async delete(id: string, userId: string) {
    const deleted = await prisma.recipient.deleteMany({
      where: { id, userId }, // Strict tenant isolation prevents IDOR!
    });

    if (deleted.count > 0) {
      await logAudit({
        actorUserId: userId,
        action: 'RECIPIENT_DELETED',
        targetUserId: userId,
        metadata: { recipientId: id },
      });
    }

    return { success: true, count: deleted.count };
  }
}

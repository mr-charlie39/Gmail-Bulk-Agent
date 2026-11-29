import { ImapFlow } from 'imapflow';
import { simpleParser, ParsedMail } from 'mailparser';
import { MailboxStatus } from '@prisma/client';
import { prisma } from '../config/db';
import { decrypt } from '../config/encryption';
import { ALLOWED_IMAP_PORTS, assertSafeMailTarget } from '../utils/ssrfGuard';
import { FollowUpService } from './followUp.service';
import { logger } from '../utils/logger';
import { logAudit } from '../utils/auditLogger';

export interface AnalyzedInboundMessage {
  kind: 'BOUNCE' | 'REPLY' | 'OTHER';
  isHardBounce: boolean;
  bounceReason?: string;
  failedRecipientEmail?: string;
  senderEmail?: string;
  messageId?: string;
  referencedMessageIds: string[];
  subject: string;
}

function normalizeMessageIds(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const item of items) {
    const matches = item.match(/<[^>]+>/g);
    if (matches) {
      for (const m of matches) out.push(m.trim().toLowerCase());
    } else if (item.trim()) {
      out.push(item.trim().toLowerCase());
    }
  }
  return Array.from(new Set(out));
}

export function stripReplyPrefix(subject: string): string {
  return subject.replace(/^(re|fwd|fw)\s*:\s*/gi, '').trim().toLowerCase();
}

export function analyzeParsedInboundEmail(mail: ParsedMail): AnalyzedInboundMessage {
  const fromAddress = mail.from?.value?.[0]?.address?.trim().toLowerCase() || '';
  const subject = (mail.subject || '').trim();
  const textBody = mail.text || '';
  const rawHeaders = mail.headerLines?.map((h) => `${h.key}: ${h.line}`).join('\n') || '';
  const attachmentText = (mail.attachments || [])
    .filter(
      (a) =>
        a.contentType?.includes('delivery-status') ||
        a.contentType?.includes('rfc822') ||
        a.filename?.toLowerCase().includes('status')
    )
    .map((a) => a.content.toString('utf8'))
    .join('\n');

  const combinedText = `${textBody}\n${attachmentText}\n${rawHeaders}`;

  const referencedMessageIds = Array.from(
    new Set([
      ...normalizeMessageIds(mail.inReplyTo),
      ...normalizeMessageIds(mail.references as string | string[] | undefined),
      ...normalizeMessageIds(
        combinedText.match(/(?:Original-Message-ID|In-Reply-To|Message-ID):\s*(<[^>]+>)/gi)?.map(
          (m) => m.replace(/^[^:]+:\s*/i, '')
        )
      ),
    ])
  );

  const isBounceSender = /^(mailer-daemon|postmaster|mail-daemon|bounce|bounces)@/i.test(fromAddress);
  const isBounceSubject =
    /undeliverable|delivery status notification|mail delivery failed|returned mail|delivery failure|failure notice|returned to sender/i.test(
      subject
    );
  const hasDsnContent =
    (mail.attachments || []).some((a) => a.contentType?.includes('delivery-status')) ||
    /Final-Recipient:\s*rfc822;|Diagnostic-Code:\s*smtp;|Action:\s*failed/i.test(combinedText);

  if (isBounceSender || isBounceSubject || hasDsnContent) {
    const finalRecipientMatch =
      combinedText.match(/Final-Recipient:\s*(?:rfc822;)?\s*([^\s<>]+@[^\s<>]+)/i) ||
      combinedText.match(/X-Failed-Recipients:\s*([^\s,;<>]+@[^\s,;<>]+)/i) ||
      combinedText.match(/Original-Recipient:\s*(?:rfc822;)?\s*([^\s<>]+@[^\s<>]+)/i);

    const statusMatch = combinedText.match(/Status:\s*([245]\.\d+\.\d+)/i);
    const diagnosticMatch = combinedText.match(/Diagnostic-Code:\s*(?:smtp;)?\s*([^\r\n]+)/i);

    const dsnStatus = statusMatch?.[1] || '';
    const isHardBounce =
      dsnStatus.startsWith('5.') ||
      /550|551|553|511|510|user unknown|no such user|does not exist|mailbox unavailable|address rejected|invalid recipient/i.test(
        combinedText
      );

    return {
      kind: 'BOUNCE',
      isHardBounce,
      bounceReason:
        diagnosticMatch?.[1]?.trim() ||
        (dsnStatus ? `SMTP DSN ${dsnStatus}` : subject || 'Delivery bounce detected'),
      failedRecipientEmail: finalRecipientMatch?.[1]?.trim().toLowerCase(),
      senderEmail: fromAddress,
      messageId: mail.messageId?.trim().toLowerCase(),
      referencedMessageIds,
      subject,
    };
  }

  if (fromAddress && (referencedMessageIds.length > 0 || /^re:/i.test(subject))) {
    return {
      kind: 'REPLY',
      isHardBounce: false,
      senderEmail: fromAddress,
      messageId: mail.messageId?.trim().toLowerCase(),
      referencedMessageIds,
      subject,
    };
  }

  return {
    kind: 'OTHER',
    isHardBounce: false,
    senderEmail: fromAddress,
    messageId: mail.messageId?.trim().toLowerCase(),
    referencedMessageIds,
    subject,
  };
}

export class ImapPollerService {
  public static async pollAllMailboxes(): Promise<{
    polledMailboxes: number;
    processedMessages: number;
    bouncesDetected: number;
    repliesDetected: number;
  }> {
    const mailboxes = await prisma.mailbox.findMany({
      where: {
        status: MailboxStatus.ACTIVE,
        imapHost: { not: null },
        imapPort: { not: null },
      },
    });

    let polledMailboxes = 0;
    let processedMessages = 0;
    let bouncesDetected = 0;
    let repliesDetected = 0;

    for (const mailbox of mailboxes) {
      try {
        const res = await this.pollSingleMailbox(mailbox.id);
        polledMailboxes += 1;
        processedMessages += res.processedMessages;
        bouncesDetected += res.bouncesDetected;
        repliesDetected += res.repliesDetected;
      } catch (err: any) {
        logger.warn(`[IMAP] Poll failed for mailbox ${mailbox.fromEmail} (${mailbox.id}): ${err?.message}`);
      }
    }

    return {
      polledMailboxes,
      processedMessages,
      bouncesDetected,
      repliesDetected,
    };
  }

  public static async pollSingleMailbox(mailboxId: string): Promise<{
    processedMessages: number;
    bouncesDetected: number;
    repliesDetected: number;
  }> {
    const mailbox = await prisma.mailbox.findUnique({ where: { id: mailboxId } });
    if (!mailbox || !mailbox.imapHost || !mailbox.imapPort) {
      return { processedMessages: 0, bouncesDetected: 0, repliesDetected: 0 };
    }

    const target = await assertSafeMailTarget(
      mailbox.imapHost,
      mailbox.imapPort,
      ALLOWED_IMAP_PORTS
    );

    const password = decrypt(
      mailbox.encryptedPassword,
      mailbox.iv,
      mailbox.authTag,
      mailbox.keyVersion
    );

    const client = new ImapFlow({
      host: target.resolvedAddresses[0].address,
      port: target.port,
      secure: mailbox.imapSecure,
      auth: {
        user: mailbox.smtpUsername,
        pass: password,
      },
      tls: {
        servername: target.host,
        minVersion: 'TLSv1.2',
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      logger: false,
    });

    let processedMessages = 0;
    let bouncesDetected = 0;
    let repliesDetected = 0;

    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');

      try {
        const uidValidity = String(client.mailbox && 'uidValidity' in client.mailbox ? client.mailbox.uidValidity : '0');
        const uidNext = Number(client.mailbox && 'uidNext' in client.mailbox ? client.mailbox.uidNext : 1);

        let startUid = 1;
        if (mailbox.lastImapUidValidity === uidValidity && mailbox.lastImapUid) {
          startUid = mailbox.lastImapUid + 1;
        } else if (uidNext > 100) {
          // On initial sync of an existing inbox, cap lookback to last 100 UIDs
          startUid = uidNext - 100;
        }

        let maxUid = mailbox.lastImapUidValidity === uidValidity ? mailbox.lastImapUid || 0 : 0;

        if (uidNext <= 1 || startUid < uidNext) {
          for await (const msg of client.fetch(`${startUid}:*`, { uid: true, source: true }, { uid: true })) {
            if (!msg.source) continue;
            if (msg.uid > maxUid) maxUid = msg.uid;

            const alreadyProcessed = await prisma.imapProcessedMessage.findUnique({
              where: {
                mailboxId_uidValidity_messageUid: {
                  mailboxId: mailbox.id,
                  uidValidity,
                  messageUid: msg.uid,
                },
              },
            });
            if (alreadyProcessed) continue;

            const parsed = await simpleParser(msg.source);
            const analyzed = analyzeParsedInboundEmail(parsed);

            await prisma.imapProcessedMessage.create({
              data: {
                mailboxId: mailbox.id,
                uidValidity,
                messageUid: msg.uid,
                messageId: analyzed.messageId || null,
                kind: analyzed.kind,
              },
            });
            processedMessages += 1;

            if (analyzed.kind === 'BOUNCE') {
              const handled = await this.handleBounce(mailbox.userId, analyzed);
              if (handled) bouncesDetected += 1;
            } else if (analyzed.kind === 'REPLY') {
              const handled = await this.handleReply(mailbox.userId, analyzed);
              if (handled) repliesDetected += 1;
            }
          }
        }

        await prisma.mailbox.update({
          where: { id: mailbox.id },
          data: {
            lastImapUid: maxUid || mailbox.lastImapUid,
            lastImapUidValidity: uidValidity,
            lastImapCheckedAt: new Date(),
          },
        });
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => undefined);
    }

    return { processedMessages, bouncesDetected, repliesDetected };
  }

  public static async handleBounce(
    userId: string,
    analyzed: AnalyzedInboundMessage
  ): Promise<boolean> {
    let sentEmail = analyzed.referencedMessageIds.length
      ? await prisma.sentEmail.findFirst({
          where: {
            userId,
            messageId: { in: analyzed.referencedMessageIds },
          },
          include: { recipient: true },
          orderBy: { sentAt: 'desc' },
        })
      : null;

    if (!sentEmail && analyzed.failedRecipientEmail) {
      sentEmail = await prisma.sentEmail.findFirst({
        where: {
          userId,
          status: 'SMTP_ACCEPTED',
          recipient: {
            email: analyzed.failedRecipientEmail,
          },
        },
        include: { recipient: true },
        orderBy: { sentAt: 'desc' },
      });
    }

    if (!sentEmail) return false;

    const bounceReason = analyzed.bounceReason || 'Delivery bounce detected via IMAP';
    const recipientEmail = (
      analyzed.failedRecipientEmail ||
      sentEmail.recipient.email
    ).trim().toLowerCase();

    await prisma.sentEmail.update({
      where: { id: sentEmail.id },
      data: {
        status: 'BOUNCED',
        bouncedAt: new Date(),
        bounceReason,
      },
    });

    await prisma.generatedEmail.updateMany({
      where: {
        userId,
        recipientId: sentEmail.recipientId,
        subject: sentEmail.subject || undefined,
        status: 'SMTP_ACCEPTED',
      },
      data: {
        status: 'BOUNCED',
        approvalStatus: 'BOUNCED',
        errorMessage: bounceReason,
      },
    });

    if (analyzed.isHardBounce) {
      await prisma.suppressionEntry.upsert({
        where: { userId_email: { userId, email: recipientEmail } },
        create: { userId, email: recipientEmail, reason: 'BOUNCE' },
        update: { reason: 'BOUNCE' },
      });
      await prisma.recipient.updateMany({
        where: { id: sentEmail.recipientId, userId },
        data: { status: 'BOUNCED' },
      });
    }

    await FollowUpService.cancelForRecipient(userId, sentEmail.recipientId, 'BOUNCED');

    await logAudit({
      actorUserId: userId,
      action: 'EMAIL_BOUNCED',
      targetUserId: userId,
      metadata: {
        sentEmailId: sentEmail.id,
        recipientEmail,
        isHardBounce: analyzed.isHardBounce,
        bounceReason,
      },
    });

    return true;
  }

  public static async handleReply(
    userId: string,
    analyzed: AnalyzedInboundMessage
  ): Promise<boolean> {
    let sentEmail = analyzed.referencedMessageIds.length
      ? await prisma.sentEmail.findFirst({
          where: {
            userId,
            OR: [
              { messageId: { in: analyzed.referencedMessageIds } },
              { threadId: { in: analyzed.referencedMessageIds } },
            ],
          },
          include: { recipient: true },
          orderBy: { sentAt: 'desc' },
        })
      : null;

    if (!sentEmail && analyzed.senderEmail) {
      const normalizedSubject = stripReplyPrefix(analyzed.subject);
      const candidates = await prisma.sentEmail.findMany({
        where: {
          userId,
          status: 'SMTP_ACCEPTED',
          recipient: { email: analyzed.senderEmail },
        },
        include: { recipient: true },
        orderBy: { sentAt: 'desc' },
        take: 10,
      });

      sentEmail =
        candidates.find(
          (c) => c.subject && stripReplyPrefix(c.subject) === normalizedSubject
        ) || null;
    }

    if (!sentEmail) return false;

    await prisma.sentEmail.update({
      where: { id: sentEmail.id },
      data: {
        status: 'REPLIED',
        repliedAt: new Date(),
        replyMessageId: analyzed.messageId || null,
      },
    });

    await FollowUpService.cancelForRecipient(userId, sentEmail.recipientId, 'REPLIED');

    await logAudit({
      actorUserId: userId,
      action: 'EMAIL_REPLY_DETECTED',
      targetUserId: userId,
      metadata: {
        sentEmailId: sentEmail.id,
        recipientEmail: sentEmail.recipient.email,
        replyMessageId: analyzed.messageId || null,
      },
    });

    return true;
  }
}

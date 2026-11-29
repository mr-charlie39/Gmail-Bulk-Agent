import { Request, Response } from 'express';
import { prisma } from '../config/db';
import { verifyUnsubscribeToken } from '../utils/unsubscribeToken';
import { logAudit } from '../utils/auditLogger';
import { logger } from '../utils/logger';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function applyUnsubscribe(token: string, req: Request) {
  const payload = verifyUnsubscribeToken(token);
  const normalizedEmail = payload.email.trim().toLowerCase();

  await prisma.suppressionEntry.upsert({
    where: {
      userId_email: {
        userId: payload.userId,
        email: normalizedEmail,
      },
    },
    create: {
      userId: payload.userId,
      email: normalizedEmail,
      reason: 'UNSUBSCRIBE',
    },
    update: {
      reason: 'UNSUBSCRIBE',
    },
  });

  await prisma.recipient.updateMany({
    where: {
      userId: payload.userId,
      email: normalizedEmail,
    },
    data: {
      status: 'UNSUBSCRIBED',
    },
  });

  // Cancel any scheduled or queued follow-ups for this recipient
  const recipients = await prisma.recipient.findMany({
    where: { userId: payload.userId, email: normalizedEmail },
    select: { id: true },
  });
  if (recipients.length > 0) {
    await prisma.followUp.updateMany({
      where: {
        userId: payload.userId,
        recipientId: { in: recipients.map((r) => r.id) },
        status: { in: ['SCHEDULED', 'QUEUED'] },
      },
      data: {
        status: 'CANCELLED',
        cancelReason: 'UNSUBSCRIBE',
      },
    });
  }

  await logAudit({
    actorUserId: payload.userId,
    action: 'RECIPIENT_UNSUBSCRIBED',
    targetUserId: payload.userId,
    metadata: {
      email: normalizedEmail,
      campaignId: payload.campaignId || null,
    },
    req,
  });

  return payload;
}

export class UnsubscribeController {
  public static async handleGet(req: Request, res: Response): Promise<void> {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    try {
      const payload = await applyUnsubscribe(token, req);
      res.status(200).type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Unsubscribed</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0f172a; color:#f8fafc; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:16px; }
    .card { max-width:440px; width:100%; background:#1e293b; border:1px solid #334155; border-radius:16px; padding:28px; text-align:center; }
    h1 { margin:0 0 10px; font-size:20px; }
    p { margin:0; color:#cbd5e1; font-size:14px; line-height:1.5; }
    code { color:#34d399; }
  </style>
</head>
<body>
  <div class="card">
    <h1>You have been unsubscribed</h1>
    <p><code>${escapeHtml(payload.email)}</code> has been removed from future outreach emails.</p>
  </div>
</body>
</html>`);
    } catch (err: any) {
      logger.warn(`Unsubscribe GET rejected: ${err?.message}`);
      res.status(400).type('html').send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Invalid Unsubscribe Link</title></head>
<body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;">
  <div style="max-width:420px;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:24px;text-align:center;">
    <h1 style="font-size:18px;">Invalid or malformed unsubscribe link</h1>
    <p style="font-size:14px;color:#cbd5e1;">This unsubscribe link could not be verified.</p>
  </div>
</body>
</html>`);
    }
  }

  public static async handlePost(req: Request, res: Response): Promise<void> {
    const token =
      (typeof req.query.token === 'string' && req.query.token) ||
      (typeof req.body?.token === 'string' && req.body.token) ||
      '';
    try {
      const payload = await applyUnsubscribe(token, req);
      res.status(200).json({
        success: true,
        unsubscribed: true,
        email: payload.email,
      });
    } catch (err: any) {
      logger.warn(`Unsubscribe POST rejected: ${err?.message}`);
      res.status(400).json({
        success: false,
        error: 'Invalid unsubscribe token.',
      });
    }
  }
}

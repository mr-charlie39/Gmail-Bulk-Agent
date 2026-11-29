import nodemailer from 'nodemailer';
import type { Request } from 'express';
import { MailboxStatus } from '@prisma/client';
import { prisma } from '../config/db';
import { encrypt, decrypt } from '../config/encryption';
import {
  getHardDailyLimitCap,
  MAILBOX_PRESETS,
} from '../config/mailboxPresets';
import {
  ALLOWED_IMAP_PORTS,
  ALLOWED_SMTP_PORTS,
  assertSafeMailTarget,
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_GREETING_TIMEOUT_MS,
  SMTP_SOCKET_TIMEOUT_MS,
} from '../utils/ssrfGuard';
import {
  computeEffectiveDailyLimit,
  computeRollingWindowUsage,
} from '../utils/mailboxPacing';
import { DnsCheckService, DnsCheckResult } from './dnsCheck.service';
import { logAudit } from '../utils/auditLogger';
import { logger } from '../utils/logger';

export const SAFE_MAILBOX_SELECT = {
  id: true,
  userId: true,
  label: true,
  presetKey: true,
  fromEmail: true,
  fromName: true,
  smtpHost: true,
  smtpPort: true,
  smtpSecure: true,
  smtpUsername: true,
  keyVersion: true,
  imapHost: true,
  imapPort: true,
  imapSecure: true,
  dailyLimit: true,
  sentToday: true,
  windowStartedAt: true,
  minDelaySeconds: true,
  maxDelaySeconds: true,
  sendWindowStart: true,
  sendWindowEnd: true,
  timezone: true,
  nextSendAt: true,
  gradualRampEnabled: true,
  rampStepPerDay: true,
  adminMaxDailyLimitOverride: true,
  lastImapUid: true,
  lastImapCheckedAt: true,
  status: true,
  lastError: true,
  lastVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function sanitizeMailboxOutput<T extends Record<string, any>>(record: T) {
  const {
    encryptedPassword: _ep,
    iv: _iv,
    authTag: _at,
    smtpPassword: _sp,
    password: _pw,
    ...rest
  } = record;

  const now = new Date();
  const rolling = rest.windowStartedAt
    ? computeRollingWindowUsage(rest.sentToday || 0, new Date(rest.windowStartedAt), now)
    : { sentToday: rest.sentToday || 0, windowStartedAt: now, windowReset: false };

  const effectiveDailyLimit =
    typeof rest.dailyLimit === 'number' && rest.createdAt
      ? computeEffectiveDailyLimit({
          dailyLimit: rest.dailyLimit,
          gradualRampEnabled: Boolean(rest.gradualRampEnabled),
          rampStepPerDay: rest.rampStepPerDay || 10,
          createdAt: new Date(rest.createdAt),
          now,
        })
      : rest.dailyLimit;

  const hardCap = getHardDailyLimitCap({
    presetKey: rest.presetKey,
    smtpHost: rest.smtpHost,
    fromEmail: rest.fromEmail,
    adminMaxDailyLimitOverride: rest.adminMaxDailyLimitOverride,
  });

  return {
    ...rest,
    sentToday: rolling.sentToday,
    effectiveDailyLimit,
    hardMaxDailyCap: hardCap,
    imapConfigured: Boolean(rest.imapHost && rest.imapPort),
  };
}

export function formatSmtpVerificationError(err: any, smtpHost: string): string {
  const rawMessage = String(err?.message || 'SMTP connection verification failed.');
  const responseCode = err?.responseCode;
  const code = err?.code;

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    if (smtpHost.toLowerCase().includes('gmail')) {
      return 'SMTP authentication failed (535). For Gmail, enable 2-Step Verification and use a 16-character App Password instead of your regular password.';
    }
    return `SMTP authentication failed (${responseCode || 'EAUTH'}). Please verify your username and password/app password.`;
  }
  if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNREFUSED') {
    return `Could not reach SMTP server ${smtpHost} (${code}). Check host, port, and TLS/STARTTLS setting.`;
  }
  return rawMessage;
}

function normalizeSmtpPasswordForHost(smtpHost: string, rawPassword: string): string {
  // Google App Passwords are displayed in 4-character groups separated by spaces ("abcd efgh ijkl mnop").
  // Strip spaces automatically for Gmail SMTP so copy-pasted app passwords work reliably.
  if (smtpHost.trim().toLowerCase() === 'smtp.gmail.com') {
    return rawPassword.replace(/\s+/g, '');
  }
  return rawPassword;
}

export async function verifySmtpCredentials(params: {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPassword: string;
}): Promise<{ verified: boolean; error: string | null }> {
  const target = await assertSafeMailTarget(
    params.smtpHost,
    params.smtpPort,
    ALLOWED_SMTP_PORTS
  );

  const transporter = nodemailer.createTransport({
    host: target.resolvedAddresses[0].address,
    port: target.port,
    secure: params.smtpSecure,
    auth: {
      user: params.smtpUsername,
      pass: params.smtpPassword,
    },
    connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
    greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
    socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    tls: {
      servername: target.host,
      minVersion: 'TLSv1.2',
    },
  });

  try {
    await transporter.verify();
    return { verified: true, error: null };
  } catch (err: any) {
    return {
      verified: false,
      error: formatSmtpVerificationError(err, params.smtpHost),
    };
  } finally {
    transporter.close();
  }
}

export class MailboxService {
  public static getPresets() {
    return MAILBOX_PRESETS;
  }

  public static async listForUser(userId: string) {
    const rows = await prisma.mailbox.findMany({
      where: { userId },
      select: SAFE_MAILBOX_SELECT,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => sanitizeMailboxOutput(row));
  }

  public static async getByIdForUser(id: string, userId: string) {
    const row = await prisma.mailbox.findFirst({
      where: { id, userId },
      select: SAFE_MAILBOX_SELECT,
    });
    return row ? sanitizeMailboxOutput(row) : null;
  }

  public static async createMailbox(
    userId: string,
    input: {
      label: string;
      presetKey?: string;
      fromEmail: string;
      fromName?: string | null;
      smtpHost: string;
      smtpPort: number;
      smtpSecure: boolean;
      smtpUsername: string;
      smtpPassword: string;
      imapHost?: string | null;
      imapPort?: number | null;
      imapSecure?: boolean;
      dailyLimit?: number;
      minDelaySeconds?: number;
      maxDelaySeconds?: number;
      sendWindowStart?: number;
      sendWindowEnd?: number;
      timezone?: string;
      gradualRampEnabled?: boolean;
      rampStepPerDay?: number;
    },
    req?: Request
  ) {
    const normalizedEmail = input.fromEmail.trim().toLowerCase();
    const hardCap = getHardDailyLimitCap({
      presetKey: input.presetKey,
      smtpHost: input.smtpHost,
      fromEmail: normalizedEmail,
    });

    const requestedLimit = input.dailyLimit ?? 30;
    if (requestedLimit > hardCap) {
      const err: any = new Error(
        `dailyLimit cannot exceed ${hardCap} for this mailbox type without administrator override.`
      );
      err.statusCode = 400;
      throw err;
    }

    // SSRF guard on SMTP and optional IMAP hosts before storing or connecting
    await assertSafeMailTarget(input.smtpHost, input.smtpPort, ALLOWED_SMTP_PORTS);
    if (input.imapHost && input.imapPort) {
      await assertSafeMailTarget(input.imapHost, input.imapPort, ALLOWED_IMAP_PORTS);
    }

    const normalizedSmtpPassword = normalizeSmtpPasswordForHost(
      input.smtpHost,
      input.smtpPassword
    );

    // Verify SMTP credentials & run DNS checks
    const [verification, dnsCheck] = await Promise.all([
      verifySmtpCredentials({
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        smtpSecure: input.smtpSecure,
        smtpUsername: input.smtpUsername.trim(),
        smtpPassword: normalizedSmtpPassword,
      }),
      DnsCheckService.checkSenderDomain(normalizedEmail),
    ]);

    const enc = encrypt(normalizedSmtpPassword);
    const now = new Date();

    const created = await prisma.mailbox.create({
      data: {
        userId,
        label: input.label.trim(),
        presetKey: input.presetKey || 'custom',
        fromEmail: normalizedEmail,
        fromName: input.fromName?.trim() || null,
        smtpHost: input.smtpHost.trim(),
        smtpPort: input.smtpPort,
        smtpSecure: input.smtpSecure,
        smtpUsername: input.smtpUsername.trim(),
        encryptedPassword: enc.encrypted,
        iv: enc.iv,
        authTag: enc.authTag,
        keyVersion: enc.keyVersion,
        imapHost: input.imapHost?.trim() || null,
        imapPort: input.imapHost ? input.imapPort || 993 : null,
        imapSecure: input.imapSecure ?? true,
        dailyLimit: requestedLimit,
        sentToday: 0,
        windowStartedAt: now,
        minDelaySeconds: input.minDelaySeconds ?? 30,
        maxDelaySeconds: input.maxDelaySeconds ?? 120,
        sendWindowStart: input.sendWindowStart ?? 8,
        sendWindowEnd: input.sendWindowEnd ?? 18,
        timezone: input.timezone || 'UTC',
        gradualRampEnabled: input.gradualRampEnabled ?? false,
        rampStepPerDay: input.rampStepPerDay ?? 10,
        status: verification.verified ? MailboxStatus.ACTIVE : MailboxStatus.ERROR,
        lastVerifiedAt: verification.verified ? now : null,
        lastError: verification.verified ? null : verification.error,
      },
      select: SAFE_MAILBOX_SELECT,
    });

    await logAudit({
      actorUserId: userId,
      action: 'MAILBOX_CREATED',
      targetUserId: userId,
      metadata: {
        mailboxId: created.id,
        fromEmail: created.fromEmail,
        smtpHost: created.smtpHost,
        smtpPort: created.smtpPort,
        verified: verification.verified,
      },
      req,
    });

    return {
      mailbox: sanitizeMailboxOutput(created),
      verification,
      dnsCheck,
    };
  }

  public static async updateMailbox(
    id: string,
    userId: string,
    updates: {
      label?: string;
      presetKey?: string;
      fromEmail?: string;
      fromName?: string | null;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUsername?: string;
      smtpPassword?: string;
      imapHost?: string | null;
      imapPort?: number | null;
      imapSecure?: boolean;
      dailyLimit?: number;
      minDelaySeconds?: number;
      maxDelaySeconds?: number;
      sendWindowStart?: number;
      sendWindowEnd?: number;
      timezone?: string;
      gradualRampEnabled?: boolean;
      rampStepPerDay?: number;
    },
    req?: Request
  ) {
    const existing = await prisma.mailbox.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      const err: any = new Error('Mailbox not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    const nextSmtpHost = updates.smtpHost !== undefined ? updates.smtpHost.trim() : existing.smtpHost;
    const nextSmtpPort = updates.smtpPort !== undefined ? updates.smtpPort : existing.smtpPort;
    const nextFromEmail =
      updates.fromEmail !== undefined ? updates.fromEmail.trim().toLowerCase() : existing.fromEmail;
    const nextPresetKey = updates.presetKey !== undefined ? updates.presetKey : existing.presetKey;
    const nextMinDelay = updates.minDelaySeconds ?? existing.minDelaySeconds;
    const nextMaxDelay = updates.maxDelaySeconds ?? existing.maxDelaySeconds;

    if (nextMaxDelay < nextMinDelay) {
      const err: any = new Error('maxDelaySeconds must be >= minDelaySeconds.');
      err.statusCode = 400;
      throw err;
    }

    const hardCap = getHardDailyLimitCap({
      presetKey: nextPresetKey,
      smtpHost: nextSmtpHost,
      fromEmail: nextFromEmail,
      adminMaxDailyLimitOverride: existing.adminMaxDailyLimitOverride,
    });

    const nextDailyLimit = updates.dailyLimit ?? existing.dailyLimit;
    if (nextDailyLimit > hardCap) {
      const err: any = new Error(
        `dailyLimit cannot exceed ${hardCap} for this mailbox without administrator override.`
      );
      err.statusCode = 400;
      throw err;
    }

    await assertSafeMailTarget(nextSmtpHost, nextSmtpPort, ALLOWED_SMTP_PORTS);

    const nextImapHost =
      updates.imapHost !== undefined ? updates.imapHost?.trim() || null : existing.imapHost;
    const nextImapPort =
      updates.imapPort !== undefined ? updates.imapPort : existing.imapPort;
    if (nextImapHost && nextImapPort) {
      await assertSafeMailTarget(nextImapHost, nextImapPort, ALLOWED_IMAP_PORTS);
    }

    const data: Record<string, any> = {
      label: updates.label !== undefined ? updates.label.trim() : existing.label,
      presetKey: nextPresetKey,
      fromEmail: nextFromEmail,
      fromName: updates.fromName !== undefined ? updates.fromName?.trim() || null : existing.fromName,
      smtpHost: nextSmtpHost,
      smtpPort: nextSmtpPort,
      smtpSecure: updates.smtpSecure ?? existing.smtpSecure,
      smtpUsername:
        updates.smtpUsername !== undefined ? updates.smtpUsername.trim() : existing.smtpUsername,
      imapHost: nextImapHost,
      imapPort: nextImapHost ? nextImapPort || 993 : null,
      imapSecure: updates.imapSecure ?? existing.imapSecure,
      dailyLimit: nextDailyLimit,
      minDelaySeconds: nextMinDelay,
      maxDelaySeconds: nextMaxDelay,
      sendWindowStart: updates.sendWindowStart ?? existing.sendWindowStart,
      sendWindowEnd: updates.sendWindowEnd ?? existing.sendWindowEnd,
      timezone: updates.timezone ?? existing.timezone,
      gradualRampEnabled: updates.gradualRampEnabled ?? existing.gradualRampEnabled,
      rampStepPerDay: updates.rampStepPerDay ?? existing.rampStepPerDay,
    };

    if (updates.smtpPassword) {
      const normalizedPassword = normalizeSmtpPasswordForHost(nextSmtpHost, updates.smtpPassword);
      const enc = encrypt(normalizedPassword);
      data.encryptedPassword = enc.encrypted;
      data.iv = enc.iv;
      data.authTag = enc.authTag;
      data.keyVersion = enc.keyVersion;
    }

    const updated = await prisma.mailbox.update({
      where: { id: existing.id },
      data,
      select: SAFE_MAILBOX_SELECT,
    });

    await logAudit({
      actorUserId: userId,
      action: 'MAILBOX_UPDATED',
      targetUserId: userId,
      metadata: {
        mailboxId: updated.id,
        fromEmail: updated.fromEmail,
        passwordRotated: Boolean(updates.smtpPassword),
      },
      req,
    });

    return sanitizeMailboxOutput(updated);
  }

  public static async deleteMailbox(id: string, userId: string, req?: Request) {
    const existing = await prisma.mailbox.findFirst({
      where: { id, userId },
      select: { id: true, fromEmail: true },
    });

    if (!existing) {
      const err: any = new Error('Mailbox not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    await prisma.mailbox.delete({ where: { id: existing.id } });

    await logAudit({
      actorUserId: userId,
      action: 'MAILBOX_DELETED',
      targetUserId: userId,
      metadata: { mailboxId: existing.id, fromEmail: existing.fromEmail },
      req,
    });

    return { success: true };
  }

  public static async pauseMailbox(id: string, userId: string, req?: Request) {
    const existing = await prisma.mailbox.findFirst({
      where: { id, userId },
      select: { id: true, fromEmail: true },
    });

    if (!existing) {
      const err: any = new Error('Mailbox not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    const updated = await prisma.mailbox.update({
      where: { id: existing.id },
      data: { status: MailboxStatus.PAUSED },
      select: SAFE_MAILBOX_SELECT,
    });

    await logAudit({
      actorUserId: userId,
      action: 'MAILBOX_PAUSED',
      targetUserId: userId,
      metadata: { mailboxId: existing.id, fromEmail: existing.fromEmail },
      req,
    });

    return sanitizeMailboxOutput(updated);
  }

  public static async resumeMailbox(id: string, userId: string, req?: Request) {
    const existing = await prisma.mailbox.findFirst({
      where: { id, userId },
      select: { id: true, fromEmail: true },
    });

    if (!existing) {
      const err: any = new Error('Mailbox not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    const updated = await prisma.mailbox.update({
      where: { id: existing.id },
      data: {
        status: MailboxStatus.ACTIVE,
        lastError: null,
      },
      select: SAFE_MAILBOX_SELECT,
    });

    await logAudit({
      actorUserId: userId,
      action: 'MAILBOX_RESUMED',
      targetUserId: userId,
      metadata: { mailboxId: existing.id, fromEmail: existing.fromEmail },
      req,
    });

    return sanitizeMailboxOutput(updated);
  }

  public static async testMailbox(id: string, userId: string, req?: Request): Promise<{
    success: boolean;
    error: string | null;
    mailbox: ReturnType<typeof sanitizeMailboxOutput>;
    dnsCheck: DnsCheckResult;
  }> {
    const existing = await prisma.mailbox.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      const err: any = new Error('Mailbox not found or unauthorized access.');
      err.statusCode = 404;
      throw err;
    }

    const plaintextPassword = decrypt(
      existing.encryptedPassword,
      existing.iv,
      existing.authTag,
      existing.keyVersion
    );

    let verification: { verified: boolean; error: string | null };
    try {
      verification = await verifySmtpCredentials({
        smtpHost: existing.smtpHost,
        smtpPort: existing.smtpPort,
        smtpSecure: existing.smtpSecure,
        smtpUsername: existing.smtpUsername,
        smtpPassword: plaintextPassword,
      });
    } catch (err: any) {
      // e.g. SSRF error
      verification = {
        verified: false,
        error: err?.message || 'SMTP verification blocked.',
      };
    }

    const dnsCheck = await DnsCheckService.checkSenderDomain(existing.fromEmail);
    const now = new Date();

    const updated = await prisma.mailbox.update({
      where: { id: existing.id },
      data: {
        status: verification.verified ? MailboxStatus.ACTIVE : MailboxStatus.ERROR,
        lastVerifiedAt: verification.verified ? now : existing.lastVerifiedAt,
        lastError: verification.verified ? null : verification.error,
      },
      select: SAFE_MAILBOX_SELECT,
    });

    await logAudit({
      actorUserId: userId,
      action: 'MAILBOX_TESTED',
      targetUserId: userId,
      metadata: {
        mailboxId: existing.id,
        fromEmail: existing.fromEmail,
        success: verification.verified,
        error: verification.error,
      },
      req,
    });

    if (!verification.verified) {
      logger.warn(`Mailbox verification failed for ${existing.fromEmail}: ${verification.error}`);
    }

    return {
      success: verification.verified,
      error: verification.error,
      mailbox: sanitizeMailboxOutput(updated),
      dnsCheck,
    };
  }
}

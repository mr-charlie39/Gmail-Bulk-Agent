import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEffectiveDailyLimit,
  computeNextDelaySeconds,
  computeRollingWindowUsage,
  isWithinSendWindow,
  TWENTY_FOUR_HOURS_MS,
} from '../utils/mailboxPacing';
import {
  getHardDailyLimitCap,
  PERSONAL_GMAIL_MAX_DAILY_CAP,
  STANDARD_MAX_DAILY_CAP,
} from '../config/mailboxPresets';
import { analyzeParsedInboundEmail } from '../services/imapPoller.service';
import { EmailQueueService } from '../services/emailQueue.service';
import { prisma } from '../config/db';

test('Rolling 24h daily cap arithmetic resets after 24 hours and enforces gradual ramp', () => {
  const base = new Date('2026-11-29T10:00:00Z');
  const withinWindow = new Date(base.getTime() + 12 * 60 * 60 * 1000);
  const afterWindow = new Date(base.getTime() + TWENTY_FOUR_HOURS_MS);

  const same = computeRollingWindowUsage(25, base, withinWindow);
  assert.equal(same.sentToday, 25);
  assert.equal(same.windowReset, false);

  const reset = computeRollingWindowUsage(25, base, afterWindow);
  assert.equal(reset.sentToday, 0);
  assert.equal(reset.windowReset, true);
  assert.equal(reset.windowStartedAt.getTime(), afterWindow.getTime());

  // Gradual ramp: starts at 30/day on day 0, +10/day up to configured dailyLimit
  const createdAt = new Date('2026-11-20T00:00:00Z');
  assert.equal(
    computeEffectiveDailyLimit({
      dailyLimit: 100,
      gradualRampEnabled: true,
      rampStepPerDay: 10,
      createdAt,
      now: new Date('2026-11-20T12:00:00Z'),
    }),
    30
  );
  assert.equal(
    computeEffectiveDailyLimit({
      dailyLimit: 100,
      gradualRampEnabled: true,
      rampStepPerDay: 10,
      createdAt,
      now: new Date('2026-11-23T00:00:00Z'),
    }),
    60
  );
  assert.equal(
    computeEffectiveDailyLimit({
      dailyLimit: 100,
      gradualRampEnabled: true,
      rampStepPerDay: 10,
      createdAt,
      now: new Date('2026-11-30T00:00:00Z'),
    }),
    100
  );

  // Hard cap rules
  assert.equal(
    getHardDailyLimitCap({ presetKey: 'gmail_ssl', smtpHost: 'smtp.gmail.com', fromEmail: 'a@gmail.com' }),
    PERSONAL_GMAIL_MAX_DAILY_CAP
  );
  assert.equal(
    getHardDailyLimitCap({ presetKey: 'custom', smtpHost: 'mail.company.com', fromEmail: 'a@company.com' }),
    STANDARD_MAX_DAILY_CAP
  );
  assert.equal(
    getHardDailyLimitCap({
      presetKey: 'gmail_ssl',
      smtpHost: 'smtp.gmail.com',
      fromEmail: 'a@gmail.com',
      adminMaxDailyLimitOverride: 800,
    }),
    800
  );
});

test('Send-window logic respects daytime, overnight, 24h windows, and timezones', () => {
  // 14:00 UTC
  const utc14 = new Date('2026-11-29T14:00:00Z');
  assert.equal(isWithinSendWindow(8, 18, 'UTC', utc14), true);
  assert.equal(isWithinSendWindow(15, 18, 'UTC', utc14), false);

  // America/New_York is UTC-5 in late November -> 14:00 UTC = 09:00 EST
  assert.equal(isWithinSendWindow(9, 17, 'America/New_York', utc14), true);
  assert.equal(isWithinSendWindow(10, 17, 'America/New_York', utc14), false);

  // Overnight window 22 -> 06
  assert.equal(isWithinSendWindow(22, 6, 'UTC', new Date('2026-11-29T23:00:00Z')), true);
  assert.equal(isWithinSendWindow(22, 6, 'UTC', new Date('2026-11-29T03:00:00Z')), true);
  assert.equal(isWithinSendWindow(22, 6, 'UTC', new Date('2026-11-29T12:00:00Z')), false);

  // 24-hour window (start === end)
  assert.equal(isWithinSendWindow(8, 8, 'UTC', utc14), true);

  // Random pacing delay bounded cleanly
  assert.equal(computeNextDelaySeconds(30, 120, () => 0), 30);
  assert.equal(computeNextDelaySeconds(30, 120, () => 0.999999), 120);
});

test('Inbound email analyzer classifies hard bounces vs replies', () => {
  const bounce = analyzeParsedInboundEmail({
    from: { value: [{ address: 'mailer-daemon@googlemail.com', name: 'Mail Delivery Subsystem' }], text: '', html: '' },
    subject: 'Delivery Status Notification (Failure)',
    text: 'Final-Recipient: rfc822; missing@example.com\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 User unknown\nOriginal-Message-ID: <msg1@sender.com>',
    inReplyTo: '<msg1@sender.com>',
    references: [],
    attachments: [],
    headerLines: [],
  } as any);

  assert.equal(bounce.kind, 'BOUNCE');
  assert.equal(bounce.isHardBounce, true);
  assert.equal(bounce.failedRecipientEmail, 'missing@example.com');
  assert.ok(bounce.referencedMessageIds.includes('<msg1@sender.com>'));

  const reply = analyzeParsedInboundEmail({
    from: { value: [{ address: 'prospect@acme.com', name: 'Prospect' }], text: '', html: '' },
    subject: 'Re: Quick question',
    text: 'Sounds good, let us chat Tuesday.',
    inReplyTo: '<msg2@sender.com>',
    references: ['<msg2@sender.com>'],
    attachments: [],
    headerLines: [],
  } as any);

  assert.equal(reply.kind, 'REPLY');
  assert.equal(reply.senderEmail, 'prospect@acme.com');
  assert.ok(reply.referencedMessageIds.includes('<msg2@sender.com>'));
});

test('State machine enqueueApprovedEmails atomically claims APPROVED -> QUEUED with singletonKey', async () => {
  const origUserFind = prisma.user.findUnique;
  const origMailboxCount = prisma.mailbox.count;
  const origMailboxFindMany = prisma.mailbox.findMany;
  const origGenFindMany = prisma.generatedEmail.findMany;
  const origGenUpdateMany = prisma.generatedEmail.updateMany;
  const origAuditCreate = prisma.auditLog.create;

  const emails = new Map<string, { id: string; userId: string; status: string; approvalStatus: string; queuedAt: Date | null }>([
    ['e1', { id: 'e1', userId: 'u1', status: 'APPROVED', approvalStatus: 'APPROVED', queuedAt: null }],
    ['e2', { id: 'e2', userId: 'u1', status: 'PENDING_APPROVAL', approvalStatus: 'PENDING_APPROVAL', queuedAt: null }],
    ['e3', { id: 'e3', userId: 'u1', status: 'APPROVED', approvalStatus: 'APPROVED', queuedAt: null }],
  ]);

  const insertedJobs: any[] = [];

  (prisma.user as any).findUnique = async () => ({ id: 'u1', status: 'ACTIVE' });
  (prisma.mailbox as any).count = async () => 1;
  (prisma.mailbox as any).findMany = async () => [{ id: 'mb-1', status: 'ACTIVE', lastError: null }];
  (prisma.auditLog as any).create = async () => ({ id: 'audit-1' });
  (prisma.generatedEmail as any).findMany = async (args: any) => {
    const ids: string[] = args.where.id.in;
    return Array.from(emails.values()).filter(
      (e) =>
        ids.includes(e.id) &&
        e.userId === args.where.userId &&
        (!args.where.status || e.status === args.where.status) &&
        (!args.where.queuedAt || e.queuedAt?.getTime() === args.where.queuedAt.getTime())
    );
  };
  (prisma.generatedEmail as any).updateMany = async (args: any) => {
    const ids: string[] = args.where.id.in;
    let count = 0;
    for (const id of ids) {
      const row = emails.get(id);
      if (row && row.userId === args.where.userId && row.status === args.where.status) {
        row.status = args.data.status;
        row.approvalStatus = args.data.approvalStatus;
        row.queuedAt = args.data.queuedAt;
        count += 1;
      }
    }
    return { count };
  };

  const mockBoss: any = {
    insert: async (jobs: any[]) => {
      insertedJobs.push(...jobs);
    },
  };

  try {
    const res = await EmailQueueService.enqueueApprovedEmails('u1', ['e1', 'e2', 'e3'], mockBoss);
    assert.equal(res.totalRequested, 3);
    assert.equal(res.queuedCount, 2);
    assert.equal(res.skippedCount, 1);
    assert.deepEqual(res.queuedIds, ['e1', 'e3']);
    assert.deepEqual(res.skippedIds, ['e2']);
    assert.equal(emails.get('e1')?.status, 'QUEUED');
    assert.equal(emails.get('e2')?.status, 'PENDING_APPROVAL');
    assert.equal(insertedJobs.length, 2);
    assert.equal(insertedJobs[0].singletonKey, 'e1');
    assert.equal(insertedJobs[1].singletonKey, 'e3');
  } finally {
    (prisma.user as any).findUnique = origUserFind;
    (prisma.mailbox as any).count = origMailboxCount;
    (prisma.mailbox as any).findMany = origMailboxFindMany;
    (prisma.generatedEmail as any).findMany = origGenFindMany;
    (prisma.generatedEmail as any).updateMany = origGenUpdateMany;
    (prisma.auditLog as any).create = origAuditCreate;
  }
});

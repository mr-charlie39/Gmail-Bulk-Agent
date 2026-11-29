import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { MailboxStatus } from '@prisma/client';
import { prisma } from '../config/db';
import { encrypt } from '../config/encryption';
import { MailSenderService } from '../services/mailSender.service';
import { EmailQueueService, EMAIL_SEND_QUEUE } from '../services/emailQueue.service';
import app from '../app';

interface CapturedMail {
  from: string;
  to: string[];
  raw: string;
}

async function startLocalSmtpServer(opts: {
  onMail?: (session: any) => { rejectCode?: number; rejectMessage?: string } | void;
}): Promise<{ port: number; captured: CapturedMail[]; close: () => Promise<void> }> {
  const captured: CapturedMail[] = [];
  const server = new SMTPServer({
    secure: false,
    disabledCommands: ['STARTTLS'],
    authOptional: false,
    onAuth(auth, _session, callback) {
      if (auth.username === 'sender@example.com' && auth.password === 'test-app-password') {
        callback(null, { user: auth.username });
      } else {
        const err: any = new Error('535 5.7.8 Authentication credentials invalid');
        err.responseCode = 535;
        callback(err);
      }
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const decision = opts.onMail?.(session);
        if (decision?.rejectCode) {
          const err: any = new Error(decision.rejectMessage || 'Rejected');
          err.responseCode = decision.rejectCode;
          return callback(err);
        }
        captured.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          raw,
        });
        callback();
      });
    },
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = (server as any).server.address() as { port: number };

  return {
    port,
    captured,
    close: () =>
      new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function createInMemoryPrismaHarness(smtpPort: number) {
  const enc = encrypt('test-app-password');
  const state = {
    mailbox: {
      id: 'mb-int-1',
      userId: 'user-int-1',
      label: 'Local SMTP',
      presetKey: 'custom',
      fromEmail: 'sender@example.com',
      fromName: 'Sender Name',
      smtpHost: '127.0.0.1',
      smtpPort,
      smtpSecure: false,
      smtpUsername: 'sender@example.com',
      encryptedPassword: enc.encrypted,
      iv: enc.iv,
      authTag: enc.authTag,
      keyVersion: enc.keyVersion,
      imapHost: null,
      imapPort: null,
      imapSecure: true,
      dailyLimit: 30,
      sentToday: 0,
      windowStartedAt: new Date(),
      minDelaySeconds: 30,
      maxDelaySeconds: 60,
      sendWindowStart: 0,
      sendWindowEnd: 0,
      timezone: 'UTC',
      nextSendAt: null as Date | null,
      gradualRampEnabled: false,
      rampStepPerDay: 10,
      adminMaxDailyLimitOverride: null,
      lastImapUid: null,
      lastImapUidValidity: null,
      lastImapCheckedAt: null,
      status: MailboxStatus.ACTIVE,
      lastError: null as string | null,
      lastVerifiedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    emails: new Map<string, any>(),
    sentEmails: [] as any[],
    suppressions: new Map<string, any>(),
    recipients: new Map<string, any>(),
    followUps: [] as any[],
  };

  state.recipients.set('rec-1', {
    id: 'rec-1',
    userId: 'user-int-1',
    email: 'prospect@client.com',
    name: 'Prospect One',
    status: 'ACTIVE',
  });

  state.emails.set('gen-1', {
    id: 'gen-1',
    userId: 'user-int-1',
    campaignId: 'camp-1',
    recipientId: 'rec-1',
    mailboxId: null,
    subject: 'Integration Test Outreach',
    body: 'Hello Prospect,\n\nLet us connect this week.',
    bodyHtml: null,
    status: 'APPROVED',
    approvalStatus: 'APPROVED',
    errorMessage: null,
    sentAt: null,
    sendingStartedAt: null,
    recipient: state.recipients.get('rec-1'),
    campaign: { id: 'camp-1', name: 'Test Camp' },
    user: { id: 'user-int-1', status: 'ACTIVE', email: 'u@example.com', fullName: 'Sender Name' },
  });

  const originals = {
    genFindUnique: prisma.generatedEmail.findUnique,
    genUpdateMany: prisma.generatedEmail.updateMany,
    genUpdate: prisma.generatedEmail.update,
    sentFindFirst: prisma.sentEmail.findFirst,
    sentCreate: prisma.sentEmail.create,
    suppFindUnique: prisma.suppressionEntry.findUnique,
    suppUpsert: prisma.suppressionEntry.upsert,
    mbFindMany: prisma.mailbox.findMany,
    mbUpdate: prisma.mailbox.update,
    mbUpdateMany: prisma.mailbox.updateMany,
    recUpdateMany: prisma.recipient.updateMany,
    recFindMany: prisma.recipient.findMany,
    fuUpdateMany: prisma.followUp.updateMany,
    auditCreate: prisma.auditLog.create,
  };

  (prisma.generatedEmail as any).findUnique = async ({ where }: any) => {
    const rec = state.emails.get(where.id);
    return rec ? { ...rec } : null;
  };
  (prisma.generatedEmail as any).updateMany = async ({ where, data }: any) => {
    const row = state.emails.get(where.id);
    if (!row || row.userId !== where.userId) return { count: 0 };
    const allowed = Array.isArray(where.status?.in) ? where.status.in : [where.status];
    if (!allowed.includes(row.status)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  };
  (prisma.generatedEmail as any).update = async ({ where, data }: any) => {
    const row = state.emails.get(where.id);
    Object.assign(row, data);
    return { ...row };
  };
  (prisma.sentEmail as any).findFirst = async ({ where }: any) => {
    return (
      state.sentEmails.find(
        (s) =>
          s.userId === where.userId &&
          s.recipientId === where.recipientId &&
          s.subject === where.subject &&
          (Array.isArray(where.status?.in)
            ? where.status.in.includes(s.status)
            : s.status === where.status)
      ) || null
    );
  };
  (prisma.sentEmail as any).create = async ({ data }: any) => {
    const item = { id: `sent-${state.sentEmails.length + 1}`, ...data };
    state.sentEmails.push(item);
    return item;
  };
  (prisma.suppressionEntry as any).findUnique = async ({ where }: any) => {
    const key = `${where.userId_email.userId}:${where.userId_email.email}`;
    return state.suppressions.get(key) || null;
  };
  (prisma.suppressionEntry as any).upsert = async ({ where, create, update }: any) => {
    const key = `${where.userId_email.userId}:${where.userId_email.email}`;
    const existing = state.suppressions.get(key);
    if (existing) {
      Object.assign(existing, update);
      return existing;
    }
    const created = { id: `supp-${state.suppressions.size + 1}`, ...create };
    state.suppressions.set(key, created);
    return created;
  };
  (prisma.mailbox as any).findMany = async ({ where }: any) => {
    return where.userId === state.mailbox.userId ? [{ ...state.mailbox }] : [];
  };
  (prisma.mailbox as any).update = async ({ data }: any) => {
    Object.assign(state.mailbox, data);
    return { ...state.mailbox };
  };
  (prisma.mailbox as any).updateMany = async ({ data }: any) => {
    Object.assign(state.mailbox, data);
    return { count: 1 };
  };
  (prisma.recipient as any).updateMany = async ({ where, data }: any) => {
    for (const r of state.recipients.values()) {
      if (
        r.userId === where.userId &&
        (!where.id || r.id === where.id) &&
        (!where.email || r.email === where.email)
      ) {
        Object.assign(r, data);
      }
    }
    return { count: 1 };
  };
  (prisma.recipient as any).findMany = async ({ where }: any) => {
    return Array.from(state.recipients.values()).filter(
      (r) => r.userId === where.userId && r.email === where.email
    );
  };
  (prisma.followUp as any).updateMany = async ({ where, data }: any) => {
    let count = 0;
    for (const f of state.followUps) {
      if (
        f.userId === where.userId &&
        (!where.recipientId?.in || where.recipientId.in.includes(f.recipientId)) &&
        (!where.recipientId || typeof where.recipientId !== 'string' || f.recipientId === where.recipientId) &&
        (!where.status?.in || where.status.in.includes(f.status))
      ) {
        Object.assign(f, data);
        count += 1;
      }
    }
    return { count };
  };
  (prisma.auditLog as any).create = async () => ({ id: 'audit-int' });

  const restore = () => {
    prisma.generatedEmail.findUnique = originals.genFindUnique;
    prisma.generatedEmail.updateMany = originals.genUpdateMany;
    prisma.generatedEmail.update = originals.genUpdate;
    prisma.sentEmail.findFirst = originals.sentFindFirst;
    prisma.sentEmail.create = originals.sentCreate;
    prisma.suppressionEntry.findUnique = originals.suppFindUnique;
    prisma.suppressionEntry.upsert = originals.suppUpsert;
    prisma.mailbox.findMany = originals.mbFindMany;
    prisma.mailbox.update = originals.mbUpdate;
    prisma.mailbox.updateMany = originals.mbUpdateMany;
    prisma.recipient.updateMany = originals.recUpdateMany;
    prisma.recipient.findMany = originals.recFindMany;
    prisma.followUp.updateMany = originals.fuUpdateMany;
    prisma.auditLog.create = originals.auditCreate;
    MailSenderService.closeAllPools();
  };

  return { state, restore };
}

test('Integration + Concurrency: two simultaneous sends produce exactly one SMTP dispatch with List-Unsubscribe & Message-ID', async () => {
  const smtp = await startLocalSmtpServer({});
  const harness = createInMemoryPrismaHarness(smtp.port);

  try {
    // Launch two simultaneous send requests for the same approved email
    const [r1, r2] = await Promise.allSettled([
      MailSenderService.sendApprovedEmail('gen-1', 'user-int-1', {
        allowLocalhostTestBypass: true,
        publicApiBaseUrl: 'https://api.example.com',
      }),
      MailSenderService.sendApprovedEmail('gen-1', 'user-int-1', {
        allowLocalhostTestBypass: true,
        publicApiBaseUrl: 'https://api.example.com',
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(smtp.captured.length, 1);

    const parsed = await simpleParser(smtp.captured[0].raw);
    assert.equal(parsed.subject, 'Integration Test Outreach');
    assert.ok(parsed.messageId?.endsWith('@example.com>'));

    const listUnsubLine =
      parsed.headerLines.find((h) => h.key.toLowerCase() === 'list-unsubscribe')?.line || '';
    const listUnsubPostLine =
      parsed.headerLines.find((h) => h.key.toLowerCase() === 'list-unsubscribe-post')?.line || '';
    assert.ok(listUnsubLine.includes('mailto:sender@example.com?subject=unsubscribe'));
    assert.ok(listUnsubLine.includes('https://api.example.com/api/unsubscribe?token='));
    assert.ok(listUnsubPostLine.includes('List-Unsubscribe=One-Click'));
    assert.ok((parsed.text || '').includes('https://api.example.com/api/unsubscribe?token='));
    assert.ok((parsed.html || '').includes('unsubscribe here'));

    // Test public one-click unsubscribe endpoint against the captured token
    const tokenMatch = listUnsubLine.match(/token=([^&>\s]+)/);
    assert.ok(tokenMatch && tokenMatch[1]);
    const token = decodeURIComponent(tokenMatch[1]);

    harness.state.followUps.push({
      id: 'fu-1',
      userId: 'user-int-1',
      recipientId: 'rec-1',
      status: 'SCHEDULED',
      cancelReason: null,
    });

    const httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = httpServer.address() as { port: number };
    try {
      const unsubRes = await fetch(
        `http://127.0.0.1:${port}/api/unsubscribe?token=${encodeURIComponent(token)}`,
        { method: 'POST' }
      );
      assert.equal(unsubRes.status, 200);
      assert.ok(harness.state.suppressions.has('user-int-1:prospect@client.com'));
      assert.equal(harness.state.recipients.get('rec-1')?.status, 'UNSUBSCRIBED');
      assert.equal(harness.state.followUps[0].status, 'CANCELLED');
      assert.equal(harness.state.followUps[0].cancelReason, 'UNSUBSCRIBE');
    } finally {
      await new Promise<void>((resolve, reject) =>
        httpServer.close((err) => (err ? reject(err) : resolve()))
      );
    }
  } finally {
    harness.restore();
    await smtp.close();
  }
});

test('Integration: worker pacing defers when nextSendAt is in future, retries 4xx up to 5 attempts, and auto-suppresses 550 invalid recipient', async () => {
  let mode: 'OK' | 'TEMP_450' | 'PERM_550' = 'OK';
  const smtp = await startLocalSmtpServer({
    onMail: () => {
      if (mode === 'TEMP_450') {
        return { rejectCode: 450, rejectMessage: '450 4.2.1 Temporarily deferred' };
      }
      if (mode === 'PERM_550') {
        return { rejectCode: 550, rejectMessage: '550 5.1.1 User unknown' };
      }
    },
  });
  const harness = createInMemoryPrismaHarness(smtp.port);

  const scheduledJobs: Array<{ queue: string; data: any; delay: number | Date }> = [];
  const mockScheduler = {
    sendAfter: async (queue: string, data: any, _opts: any, delay: number | Date) => {
      scheduledJobs.push({ queue, data, delay });
      return 'job-scheduled';
    },
  };

  try {
    // 1. Successful paced send sets nextSendAt in the future
    harness.state.emails.get('gen-1').status = 'QUEUED';
    const okRes = await EmailQueueService.processJob(
      { kind: 'EMAIL', generatedEmailId: 'gen-1', userId: 'user-int-1', attempt: 1 },
      mockScheduler,
      { allowLocalhostTestBypass: true }
    );
    assert.equal(okRes.outcome, 'SENT');
    assert.ok(harness.state.mailbox.nextSendAt);
    assert.ok(harness.state.mailbox.nextSendAt!.getTime() > Date.now());

    // 2. Second email during pacing cooldown is deferred, not failed
    harness.state.emails.set('gen-2', {
      ...harness.state.emails.get('gen-1'),
      id: 'gen-2',
      subject: 'Second Email',
      status: 'QUEUED',
      approvalStatus: 'QUEUED',
    });
    const deferRes = await EmailQueueService.processJob(
      { kind: 'EMAIL', generatedEmailId: 'gen-2', userId: 'user-int-1', attempt: 1 },
      mockScheduler,
      { allowLocalhostTestBypass: true }
    );
    assert.equal(deferRes.outcome, 'DEFERRED');
    assert.equal(scheduledJobs[0].queue, EMAIL_SEND_QUEUE);
    assert.equal(harness.state.emails.get('gen-2').status, 'QUEUED');

    // 3. Transient 450 error schedules exponential retry (attempts 1..4) and marks FAILED on attempt 5
    harness.state.mailbox.nextSendAt = null;
    mode = 'TEMP_450';
    const retryRes = await EmailQueueService.processJob(
      { kind: 'EMAIL', generatedEmailId: 'gen-2', userId: 'user-int-1', attempt: 1 },
      mockScheduler,
      { allowLocalhostTestBypass: true }
    );
    assert.equal(retryRes.outcome, 'RETRY_SCHEDULED');
    assert.equal(scheduledJobs[1].data.attempt, 2);
    assert.equal(scheduledJobs[1].delay, 30);

    const exhaustedRes = await EmailQueueService.processJob(
      { kind: 'EMAIL', generatedEmailId: 'gen-2', userId: 'user-int-1', attempt: 5 },
      mockScheduler,
      { allowLocalhostTestBypass: true }
    );
    assert.equal(exhaustedRes.outcome, 'FAILED');
    assert.equal(harness.state.emails.get('gen-2').status, 'FAILED');

    // 4. Permanent 550 invalid recipient fails immediately and adds to suppression + cancels followUps
    harness.state.mailbox.nextSendAt = null;
    harness.state.followUps.push({
      id: 'fu-bounce-1',
      userId: 'user-int-1',
      recipientId: 'rec-1',
      status: 'SCHEDULED',
      cancelReason: null,
    });
    harness.state.emails.set('gen-3', {
      ...harness.state.emails.get('gen-1'),
      id: 'gen-3',
      subject: 'Invalid Recipient Email',
      status: 'QUEUED',
      approvalStatus: 'QUEUED',
    });
    mode = 'PERM_550';
    const permRes = await EmailQueueService.processJob(
      { kind: 'EMAIL', generatedEmailId: 'gen-3', userId: 'user-int-1', attempt: 1 },
      mockScheduler,
      { allowLocalhostTestBypass: true }
    );
    assert.equal(permRes.outcome, 'FAILED');
    assert.equal(harness.state.emails.get('gen-3').status, 'FAILED');
    assert.ok(harness.state.suppressions.has('user-int-1:prospect@client.com'));
    assert.equal(harness.state.suppressions.get('user-int-1:prospect@client.com').reason, 'BOUNCE');
    assert.equal(harness.state.followUps[0].status, 'CANCELLED');
    assert.equal(harness.state.followUps[0].cancelReason, 'BOUNCE' in harness.state.followUps[0] ? 'BOUNCE' : 'BOUNCED');
  } finally {
    harness.restore();
    await smtp.close();
  }
});

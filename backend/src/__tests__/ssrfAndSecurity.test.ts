import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/db';
import { env } from '../config/env';
import {
  ALLOWED_SMTP_PORTS,
  assertSafeMailTarget,
  createPinnedSafeLookup,
  getBlockedIpReason,
  SsrfGuardError,
} from '../utils/ssrfGuard';
import { classifySmtpError } from '../utils/smtpErrorClassifier';
import {
  buildUnsubscribeUrl,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../utils/unsubscribeToken';
import { SAFE_MAILBOX_SELECT, sanitizeMailboxOutput } from '../services/mailbox.service';
import { encrypt, decrypt } from '../config/encryption';

test('SSRF guard blocks private, loopback, link-local, CGNAT, metadata, and IPv6 addresses', async () => {
  const blockedIps = [
    '127.0.0.1',
    '127.255.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '100.64.0.1',
    '100.127.255.254',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    '::',
    'fc00::1',
    'fd00:ec2::254',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::127.0.0.1',
  ];

  for (const ip of blockedIps) {
    assert.ok(getBlockedIpReason(ip), `Expected ${ip} to be blocked`);
    await assert.rejects(
      () => assertSafeMailTarget(ip, 587, ALLOWED_SMTP_PORTS),
      SsrfGuardError
    );
  }

  // Public IPv4 and IPv6 should pass
  assert.equal(getBlockedIpReason('93.184.216.34'), null);
  assert.equal(getBlockedIpReason('2606:2800:220:1:248:1893:25c8:1946'), null);
});

test('SSRF guard enforces allowed SMTP ports and blocks internal hostnames', async () => {
  await assert.rejects(
    () =>
      assertSafeMailTarget('smtp.example.com', 22, ALLOWED_SMTP_PORTS, async () => [
        { address: '93.184.216.34', family: 4 },
      ]),
    /Port 22 is not allowed/
  );

  await assert.rejects(
    () =>
      assertSafeMailTarget('smtp.example.com', 443, ALLOWED_SMTP_PORTS, async () => [
        { address: '93.184.216.34', family: 4 },
      ]),
    /Port 443 is not allowed/
  );

  for (const badHost of ['localhost', 'mail.localhost', 'internal.local', 'metadata.google.internal']) {
    await assert.rejects(
      () => assertSafeMailTarget(badHost, 587, ALLOWED_SMTP_PORTS),
      SsrfGuardError
    );
  }

  const ok = await assertSafeMailTarget('smtp.example.com', 587, ALLOWED_SMTP_PORTS, async () => [
    { address: '93.184.216.34', family: 4 },
  ]);
  assert.equal(ok.host, 'smtp.example.com');
  assert.equal(ok.port, 587);
});

test('SSRF guard defeats DNS rebinding (mixed records & lookup-time rebinding)', async () => {
  // 1. Rejects if ANY returned record is private/internal
  await assert.rejects(
    () =>
      assertSafeMailTarget('rebind.example.com', 587, ALLOWED_SMTP_PORTS, async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]),
    SsrfGuardError
  );

  // 2. Pinned lookup pins safe IP for target host and blocks if another host resolves to private IP
  const validated = await assertSafeMailTarget(
    'smtp.example.com',
    465,
    ALLOWED_SMTP_PORTS,
    async () => [{ address: '93.184.216.34', family: 4 }]
  );

  let lookupCalls = 0;
  const pinnedLookup = createPinnedSafeLookup(validated, async () => {
    lookupCalls += 1;
    // Simulates DNS rebinding to loopback on a subsequent lookup
    return [{ address: '127.0.0.1', family: 4 }];
  });

  // For the validated host, pinnedLookup uses the previously validated IP without re-resolving
  await new Promise<void>((resolve, reject) => {
    pinnedLookup('smtp.example.com', {}, (err, address) => {
      if (err) return reject(err);
      assert.equal(address, '93.184.216.34');
      assert.equal(lookupCalls, 0);
      resolve();
    });
  });

  // For any unpinned hostname that rebinds to 127.0.0.1, pinnedLookup rejects
  await new Promise<void>((resolve, reject) => {
    pinnedLookup('evil-rebind.example.com', {}, (err) => {
      if (!err) return reject(new Error('Expected pinnedLookup to reject rebound IP'));
      assert.equal(err.code, 'ESSRFBLOCKED');
      resolve();
    });
  });
});

test('SMTP error classifier categorizes 4xx/network, 5xx permanent, invalid-recipient, and auth errors', () => {
  const transient4xx = classifySmtpError({ responseCode: 451, response: '451 4.3.0 Temporary failure' });
  assert.equal(transient4xx.retryable, true);
  assert.equal(transient4xx.permanent, false);
  assert.equal(transient4xx.authFailure, false);

  const networkErr = classifySmtpError({ code: 'ETIMEDOUT', message: 'Connection timed out' });
  assert.equal(networkErr.retryable, true);
  assert.equal(networkErr.permanent, false);

  const invalidRecipient = classifySmtpError({
    responseCode: 550,
    response: '550 5.1.1 The email account that you tried to reach does not exist',
  });
  assert.equal(invalidRecipient.category, 'PERMANENT_INVALID_RECIPIENT');
  assert.equal(invalidRecipient.permanent, true);
  assert.equal(invalidRecipient.retryable, false);
  assert.equal(invalidRecipient.addToSuppression, true);

  const generic5xx = classifySmtpError({
    responseCode: 554,
    response: '554 Message rejected by policy',
  });
  assert.equal(generic5xx.category, 'PERMANENT');
  assert.equal(generic5xx.permanent, true);
  assert.equal(generic5xx.addToSuppression, false);

  const authErr = classifySmtpError({
    code: 'EAUTH',
    responseCode: 535,
    response: '535-5.7.8 Username and Password not accepted',
  });
  assert.equal(authErr.category, 'AUTH_ERROR');
  assert.equal(authErr.authFailure, true);
  assert.equal(authErr.retryable, false);
});

test('HMAC unsubscribe token signing verifies valid tokens and rejects tampering', () => {
  const secret = 'super-secret-hmac-key-for-tests-12345';
  const token = createUnsubscribeToken(
    {
      userId: 'user-123',
      email: 'Prospect@Example.COM ',
      campaignId: 'camp-1',
    },
    secret
  );

  const verified = verifyUnsubscribeToken(token, secret);
  assert.equal(verified.userId, 'user-123');
  assert.equal(verified.email, 'prospect@example.com');
  assert.equal(verified.campaignId, 'camp-1');

  const url = buildUnsubscribeUrl(token, 'https://api.example.com/');
  assert.ok(url.startsWith('https://api.example.com/api/unsubscribe?token='));

  // Tamper payload
  const [payloadB64, sig] = token.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ userId: 'attacker', email: 'prospect@example.com', iat: 1 }),
    'utf8'
  ).toString('base64url');
  assert.throws(() => verifyUnsubscribeToken(`${tamperedPayload}.${sig}`, secret));

  // Tamper signature
  assert.throws(() => verifyUnsubscribeToken(`${payloadB64}.invalid-sig`, secret));

  // Wrong secret
  assert.throws(() => verifyUnsubscribeToken(token, 'wrong-secret-key-1234567890'));
});

test('Mailbox sanitization and SAFE_MAILBOX_SELECT never expose encrypted passwords or keys', () => {
  assert.equal('encryptedPassword' in SAFE_MAILBOX_SELECT, false);
  assert.equal('iv' in SAFE_MAILBOX_SELECT, false);
  assert.equal('authTag' in SAFE_MAILBOX_SELECT, false);

  const enc = encrypt('my-super-secret-app-password');
  assert.notEqual(enc.encrypted, 'my-super-secret-app-password');
  assert.equal(decrypt(enc.encrypted, enc.iv, enc.authTag, enc.keyVersion), 'my-super-secret-app-password');

  const sanitized = sanitizeMailboxOutput({
    id: 'mb-1',
    userId: 'u-1',
    label: 'Work Gmail',
    presetKey: 'gmail_ssl',
    fromEmail: 'sender@gmail.com',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    smtpUsername: 'sender@gmail.com',
    encryptedPassword: enc.encrypted,
    iv: enc.iv,
    authTag: enc.authTag,
    smtpPassword: 'leak',
    password: 'leak',
    keyVersion: enc.keyVersion,
    dailyLimit: 30,
    sentToday: 5,
    windowStartedAt: new Date(),
    createdAt: new Date(),
  });

  const serialized = JSON.stringify(sanitized);
  assert.equal('encryptedPassword' in sanitized, false);
  assert.equal('iv' in sanitized, false);
  assert.equal('authTag' in sanitized, false);
  assert.equal('smtpPassword' in sanitized, false);
  assert.equal('password' in sanitized, false);
  assert.equal(serialized.includes(enc.encrypted), false);
});

test('Auth middleware rejects ?token= query parameter authentication', async () => {
  const token = jwt.sign({ id: 'u-1', email: 'u@example.com', role: 'USER' }, env.JWT_SECRET, {
    expiresIn: '1h',
  });

  const origFindUnique = prisma.user.findUnique;
  (prisma.user as any).findUnique = async () => ({
    id: 'u-1',
    fullName: 'User One',
    email: 'u@example.com',
    role: 'USER',
    status: 'ACTIVE',
    mustChangePassword: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  try {
    const queryRes = await fetch(
      `http://127.0.0.1:${port}/api/user/mailboxes?token=${encodeURIComponent(token)}`
    );
    assert.equal(queryRes.status, 401);

    const headerRes = await fetch(`http://127.0.0.1:${port}/api/user/mailboxes/presets`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(headerRes.status, 200);
  } finally {
    (prisma.user as any).findUnique = origFindUnique;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

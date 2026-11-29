import crypto from 'crypto';
import { env } from '../config/env';

export interface UnsubscribeTokenPayload {
  userId: string;
  email: string;
  recipientId?: string;
  campaignId?: string;
  iat: number;
}

function getSecret(overrideSecret?: string): string {
  return overrideSecret || env.UNSUBSCRIBE_TOKEN_SECRET;
}

function signPayloadB64(payloadB64: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');
}

export function createUnsubscribeToken(
  params: {
    userId: string;
    email: string;
    recipientId?: string;
    campaignId?: string;
    iat?: number;
  },
  secretOverride?: string
): string {
  const payload: UnsubscribeTokenPayload = {
    userId: params.userId,
    email: params.email.trim().toLowerCase(),
    ...(params.recipientId ? { recipientId: params.recipientId } : {}),
    ...(params.campaignId ? { campaignId: params.campaignId } : {}),
    iat: params.iat ?? Math.floor(Date.now() / 1000),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayloadB64(payloadB64, getSecret(secretOverride));
  return `${payloadB64}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secretOverride?: string
): UnsubscribeTokenPayload {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing unsubscribe token.');
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Malformed unsubscribe token.');
  }

  const [payloadB64, providedSig] = parts;
  const expectedSig = signPayloadB64(payloadB64, getSecret(secretOverride));

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new Error('Invalid unsubscribe token signature.');
  }

  let parsed: any;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Corrupted unsubscribe token payload.');
  }

  if (
    !parsed ||
    typeof parsed.userId !== 'string' ||
    !parsed.userId ||
    typeof parsed.email !== 'string' ||
    !parsed.email.includes('@')
  ) {
    throw new Error('Invalid unsubscribe token claims.');
  }

  return {
    userId: parsed.userId,
    email: parsed.email.trim().toLowerCase(),
    recipientId: typeof parsed.recipientId === 'string' ? parsed.recipientId : undefined,
    campaignId: typeof parsed.campaignId === 'string' ? parsed.campaignId : undefined,
    iat: typeof parsed.iat === 'number' ? parsed.iat : 0,
  };
}

export function buildUnsubscribeUrl(token: string, publicApiBaseUrl?: string): string {
  const base = (publicApiBaseUrl || env.PUBLIC_API_URL || `http://localhost:${env.PORT}`).replace(
    /\/+$/,
    ''
  );
  return `${base}/api/unsubscribe?token=${encodeURIComponent(token)}`;
}

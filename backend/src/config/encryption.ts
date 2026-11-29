import crypto from 'crypto';
import { env } from './env';

const ALGORITHM = 'aes-256-gcm';

function deriveKey(rawSecret: string): Buffer {
  return crypto.createHash('sha256').update(rawSecret).digest();
}

function getKeyForVersion(keyVersion: number): Buffer {
  const activeVersion = env.TOKEN_ENCRYPTION_KEY_VERSION || 1;
  if (keyVersion === activeVersion) {
    return deriveKey(env.TOKEN_ENCRYPTION_KEY);
  }
  if (env.TOKEN_ENCRYPTION_KEY_PREVIOUS && keyVersion === activeVersion - 1) {
    return deriveKey(env.TOKEN_ENCRYPTION_KEY_PREVIOUS);
  }
  throw new Error(`Unsupported encryption keyVersion ${keyVersion}. Configure rotation key before decrypting.`);
}

export interface EncryptedData {
  encrypted: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

export function encrypt(text: string, keyVersion = env.TOKEN_ENCRYPTION_KEY_VERSION || 1): EncryptedData {
  const iv = crypto.randomBytes(16);
  const key = getKeyForVersion(keyVersion);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const authTag = cipher.getAuthTag().toString('hex');

  return {
    encrypted,
    iv: iv.toString('hex'),
    authTag,
    keyVersion,
  };
}

export function decrypt(
  encrypted: string,
  ivHex: string,
  authTagHex: string,
  keyVersion = 1
): string {
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const key = getKeyForVersion(keyVersion);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);

  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

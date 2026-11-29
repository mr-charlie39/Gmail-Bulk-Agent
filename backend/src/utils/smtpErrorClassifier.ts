export type SmtpErrorCategory =
  | 'AUTH_ERROR'
  | 'PERMANENT_INVALID_RECIPIENT'
  | 'PERMANENT'
  | 'RETRYABLE';

export interface ClassifiedSmtpError {
  category: SmtpErrorCategory;
  retryable: boolean;
  permanent: boolean;
  authFailure: boolean;
  addToSuppression: boolean;
  suppressionReason?: 'BOUNCE';
  responseCode?: number;
  code?: string;
  message: string;
}

const RETRYABLE_NODE_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ESOCKET',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EDNS',
  'ESTREAM',
]);

const INVALID_RECIPIENT_PATTERNS = [
  /user\s+unknown/i,
  /unknown\s+user/i,
  /no\s+such\s+user/i,
  /does\s+not\s+exist/i,
  /mailbox\s+unavailable/i,
  /mailbox\s+not\s+found/i,
  /recipient\s+address\s+rejected/i,
  /invalid\s+recipient/i,
  /address\s+not\s+found/i,
  /no\s+mailbox\s+here/i,
  /5\.1\.[123]/,
  /5\.1\.10/,
];

const AUTH_ERROR_PATTERNS = [
  /authentication\s+failed/i,
  /invalid\s+credentials/i,
  /username\s+and\s+password\s+not\s+accepted/i,
  /bad\s+credentials/i,
  /auth\s+failed/i,
];

export function classifySmtpError(err: any): ClassifiedSmtpError {
  const code = typeof err?.code === 'string' ? err.code.toUpperCase() : undefined;
  const responseCode =
    typeof err?.responseCode === 'number'
      ? err.responseCode
      : typeof err?.statusCode === 'number'
      ? err.statusCode
      : undefined;
  const rawMessage = String(err?.response || err?.message || 'SMTP error');

  // 1. Authentication failures
  if (
    code === 'EAUTH' ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530 ||
    AUTH_ERROR_PATTERNS.some((re) => re.test(rawMessage))
  ) {
    return {
      category: 'AUTH_ERROR',
      retryable: false,
      permanent: false,
      authFailure: true,
      addToSuppression: false,
      responseCode,
      code,
      message: rawMessage,
    };
  }

  // 2. Permanent 5xx SMTP errors
  if (responseCode !== undefined && responseCode >= 500 && responseCode < 600) {
    const isInvalidRecipient =
      responseCode === 550 ||
      responseCode === 551 ||
      responseCode === 553 ||
      responseCode === 510 ||
      responseCode === 511 ||
      INVALID_RECIPIENT_PATTERNS.some((re) => re.test(rawMessage));

    if (isInvalidRecipient) {
      return {
        category: 'PERMANENT_INVALID_RECIPIENT',
        retryable: false,
        permanent: true,
        authFailure: false,
        addToSuppression: true,
        suppressionReason: 'BOUNCE',
        responseCode,
        code,
        message: rawMessage,
      };
    }

    return {
      category: 'PERMANENT',
      retryable: false,
      permanent: true,
      authFailure: false,
      addToSuppression: false,
      responseCode,
      code,
      message: rawMessage,
    };
  }

  // 3. Transient 4xx SMTP errors
  if (responseCode !== undefined && responseCode >= 400 && responseCode < 500) {
    return {
      category: 'RETRYABLE',
      retryable: true,
      permanent: false,
      authFailure: false,
      addToSuppression: false,
      responseCode,
      code,
      message: rawMessage,
    };
  }

  // 4. Network / socket / DNS errors
  if (
    (code && RETRYABLE_NODE_CODES.has(code)) ||
    /timeout|timed out|socket close|connection closed|econnreset|try again/i.test(rawMessage)
  ) {
    return {
      category: 'RETRYABLE',
      retryable: true,
      permanent: false,
      authFailure: false,
      addToSuppression: false,
      responseCode,
      code,
      message: rawMessage,
    };
  }

  // Default: treat unknown transient errors as retryable so worker can exhaust retries safely
  return {
    category: 'RETRYABLE',
    retryable: true,
    permanent: false,
    authFailure: false,
    addToSuppression: false,
    responseCode,
    code,
    message: rawMessage,
  };
}

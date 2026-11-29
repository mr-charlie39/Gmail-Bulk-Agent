export type OperationalErrorCode =
  | 'MAILBOX_NOT_CONNECTED'
  | 'TOKEN_EXPIRED'
  | 'RECIPIENT_SUPPRESSED'
  | 'NOT_APPROVED'
  | 'DUPLICATE_SEND'
  | 'ATTACHMENT_MISSING'
  | 'RATE_LIMITED'
  | 'VALIDATION_ERROR'
  | 'TENANT_VIOLATION'
  | 'ACCOUNT_INACTIVE'
  | 'CONCURRENT_SEND'
  | 'MISSING_COMPANY'
  | 'NOT_FOUND';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: OperationalErrorCode | string;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    statusCode: number,
    code: OperationalErrorCode | string,
    isOperational = true
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

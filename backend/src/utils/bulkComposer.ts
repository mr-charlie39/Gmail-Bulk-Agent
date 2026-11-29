import { AppError } from './appError';

export const MAX_CONCERN_LENGTH = 150;

export function stripHeaderControlChars(raw: string): string {
  return (raw || '')
    .replace(/[\r\n\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeConcern(rawConcern: string): string {
  const cleaned = stripHeaderControlChars(rawConcern);
  if (!cleaned) {
    throw new AppError('Concern is required.', 400, 'VALIDATION_ERROR');
  }
  if (cleaned.length > MAX_CONCERN_LENGTH) {
    throw new AppError(
      `Concern must be at most ${MAX_CONCERN_LENGTH} characters.`,
      400,
      'VALIDATION_ERROR'
    );
  }
  return cleaned;
}

export function buildBulkSubject(concern: string, companyName: string): string {
  const cleanConcern = normalizeConcern(concern);
  const cleanCompany = stripHeaderControlChars(companyName);
  if (!cleanCompany) {
    throw new AppError(
      'Company name is required to build the email subject.',
      400,
      'MISSING_COMPANY'
    );
  }
  return `${cleanConcern} ${cleanCompany} Team`;
}

export function detectUnknownTokens(bodyTemplate: string): string[] {
  const matches = (bodyTemplate || '').match(/\{\{[^}]*\}\}/g) || [];
  const unknown = new Set<string>();
  for (const token of matches) {
    if (token !== '{{company}}') {
      unknown.add(token);
    }
  }
  return Array.from(unknown);
}

export function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderBulkBody(
  bodyTemplate: string,
  companyName: string
): { bodyText: string; bodyHtml: string } {
  const cleanCompany = stripHeaderControlChars(companyName);
  if (!cleanCompany) {
    throw new AppError(
      'Company name is required for recipient personalization.',
      400,
      'MISSING_COMPANY'
    );
  }

  const trimmed = (bodyTemplate || '').trim();
  if (!trimmed) {
    throw new AppError('Email body content is required.', 400, 'VALIDATION_ERROR');
  }

  const unknown = detectUnknownTokens(trimmed);
  if (unknown.length > 0) {
    throw new AppError(
      `Unknown template token(s): ${unknown.join(', ')}. Only {{company}} is supported.`,
      400,
      'VALIDATION_ERROR'
    );
  }

  const bodyText = trimmed.replace(/\{\{company\}\}/g, cleanCompany);

  // Safety check: no {{...}} should remain
  if (/\{\{[^}]*\}\}/.test(bodyText)) {
    throw new AppError(
      'Unresolved template tokens remain after substitution.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const escaped = escapeHtmlText(bodyText);
  const bodyHtml = `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.6; color: #222222;"><p>${escaped
    .replace(/\r\n/g, '\n')
    .replace(/\n\n+/g, '</p><p>')
    .replace(/\n/g, '<br/>')}</p></div>`;

  return { bodyText, bodyHtml };
}

export const CONCERN_MAX_LENGTH = 150;
export const MAX_RECIPIENTS_PER_BATCH = 1000;

export function stripHeaderControlChars(value: string): string {
  return value.replace(/[\r\n\x00-\x1F\x7F]+/g, ' ');
}

export function normalizeConcern(raw: string): string {
  return stripHeaderControlChars(raw).replace(/\s+/g, ' ').trim();
}

export function buildBulkSubject(concern: string, companyName: string): string {
  const cleanConcern = normalizeConcern(concern);
  const cleanCompany = stripHeaderControlChars(companyName).replace(/\s+/g, ' ').trim();
  if (!cleanConcern || !cleanCompany) return '';
  return `${cleanConcern} ${cleanCompany} Team`;
}

export function detectUnknownTokens(bodyTemplate: string): string[] {
  const matches = bodyTemplate.match(/\{\{[^}]*\}\}/g) || [];
  const unknown = new Set<string>();
  for (const token of matches) {
    if (token !== '{{company}}') {
      unknown.add(token);
    }
  }
  return Array.from(unknown);
}

export function renderBodyPreview(bodyTemplate: string, companyName: string): string {
  return bodyTemplate.replace(/\{\{company\}\}/g, companyName);
}

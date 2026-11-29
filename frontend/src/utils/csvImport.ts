import Papa from 'papaparse';

export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CSV_ROWS = 5000;
export const CSV_CHUNK_SIZE = 500;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= 254 && EMAIL_REGEX.test(trimmed);
}

export interface ParsedCsvRecipient {
  email: string;
  company: string;
  name?: string;
  website?: string;
}

export interface CsvRowIssue {
  rowNumber: number;
  rawEmail: string;
  rawCompany: string;
  reason: 'INVALID_EMAIL' | 'MISSING_COMPANY' | 'DUPLICATE_EMAIL' | 'SUPPRESSED';
}

export interface CsvParseSummary {
  totalRows: number;
  validRows: ParsedCsvRecipient[];
  missingCompanyRows: Array<{ rowNumber: number; email: string; name?: string; website?: string }>;
  invalidRows: CsvRowIssue[];
  duplicateCount: number;
  suppressedRows: ParsedCsvRecipient[];
  previewRows: Array<{
    rowNumber: number;
    email: string;
    company: string;
    name?: string;
    status: 'VALID' | 'MISSING_COMPANY' | 'INVALID_EMAIL' | 'DUPLICATE' | 'SUPPRESSED';
  }>;
  headerless: boolean;
  warnings: string[];
}

export const SAMPLE_CSV_CONTENT = [
  'email,company,name,website',
  'alex@acme.io,Acme Corp,Alex Rivera,https://acme.io',
  'priya@northstar.co,Northstar Labs,Priya Nair,https://northstar.co',
  'sam@brightpath.ai,BrightPath AI,Sam Chen,https://brightpath.ai',
].join('\n');

export function downloadSampleCsv(): void {
  const blob = new Blob([SAMPLE_CSV_CONTENT], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'recipients-sample.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const EMAIL_ALIASES = new Set([
  'email',
  'e-mail',
  'email_address',
  'email address',
  'work_email',
  'work email',
  'recipient',
  'mail',
]);

const COMPANY_ALIASES = new Set([
  'company',
  'company_name',
  'company name',
  'organization',
  'org',
  'org_name',
  'business',
  'account',
]);

const NAME_ALIASES = new Set([
  'name',
  'full_name',
  'full name',
  'contact',
  'contact_name',
  'contact name',
]);

const FIRST_NAME_ALIASES = new Set(['first_name', 'first name', 'firstname']);
const LAST_NAME_ALIASES = new Set(['last_name', 'last name', 'lastname']);
const WEBSITE_ALIASES = new Set(['website', 'url', 'site', 'domain', 'company_website']);

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isHeaderlessFirstRow(row: string[]): boolean {
  if (!row || row.length === 0) return false;
  const firstCell = (row[0] || '').trim();
  return isValidEmail(firstCell);
}

export function parseRecipientCsvText(
  rawText: string,
  suppressedEmails: Set<string> = new Set()
): CsvParseSummary {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const warnings: string[] = [];

  const parsedMatrix = Papa.parse<string[]>(cleanText, {
    header: false,
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', ';', '\t', '|'],
  });

  if (parsedMatrix.errors.length > 0) {
    warnings.push(`CSV parser noticed ${parsedMatrix.errors.length} formatting issue(s).`);
  }

  const rows = (parsedMatrix.data || []).filter((r) => r.some((cell) => (cell || '').trim() !== ''));
  if (rows.length === 0) {
    return {
      totalRows: 0,
      validRows: [],
      missingCompanyRows: [],
      invalidRows: [],
      duplicateCount: 0,
      suppressedRows: [],
      previewRows: [],
      headerless: false,
      warnings: ['The CSV file is empty.'],
    };
  }

  const headerless = isHeaderlessFirstRow(rows[0]);
  const dataRows = headerless ? rows : rows.slice(1);

  if (dataRows.length > MAX_CSV_ROWS) {
    throw new Error(`CSV has ${dataRows.length} rows, which exceeds the ${MAX_CSV_ROWS}-row limit.`);
  }

  let emailIdx = 0;
  let companyIdx = 1;
  let nameIdx = 2;
  let firstNameIdx = -1;
  let lastNameIdx = -1;
  let websiteIdx = 3;

  if (!headerless) {
    const headers = rows[0].map(normalizeHeader);
    emailIdx = headers.findIndex((h) => EMAIL_ALIASES.has(h));
    companyIdx = headers.findIndex((h) => COMPANY_ALIASES.has(h));
    nameIdx = headers.findIndex((h) => NAME_ALIASES.has(h));
    firstNameIdx = headers.findIndex((h) => FIRST_NAME_ALIASES.has(h));
    lastNameIdx = headers.findIndex((h) => LAST_NAME_ALIASES.has(h));
    websiteIdx = headers.findIndex((h) => WEBSITE_ALIASES.has(h));

    if (emailIdx === -1) {
      throw new Error(
        'Could not find an Email column. Expected a header like "email" (or provide headerless columns: email, company, name).'
      );
    }
    if (companyIdx === -1) {
      warnings.push('No "company" column detected; rows without company will be flagged as Needs company.');
    }
  } else {
    warnings.push('No header row detected — treating columns as: email, company, name, website.');
  }

  const seenEmails = new Set<string>();
  const validRows: ParsedCsvRecipient[] = [];
  const missingCompanyRows: Array<{ rowNumber: number; email: string; name?: string; website?: string }> = [];
  const invalidRows: CsvRowIssue[] = [];
  const suppressedRows: ParsedCsvRecipient[] = [];
  const previewRows: CsvParseSummary['previewRows'] = [];
  let duplicateCount = 0;

  dataRows.forEach((cells, idx) => {
    const rowNumber = headerless ? idx + 1 : idx + 2;
    const rawEmail = (cells[emailIdx] || '').trim();
    const rawCompany = companyIdx >= 0 ? (cells[companyIdx] || '').trim() : '';
    const rawWebsite = websiteIdx >= 0 ? (cells[websiteIdx] || '').trim() : '';

    let rawName = nameIdx >= 0 ? (cells[nameIdx] || '').trim() : '';
    if (!rawName && (firstNameIdx >= 0 || lastNameIdx >= 0)) {
      const fn = firstNameIdx >= 0 ? (cells[firstNameIdx] || '').trim() : '';
      const ln = lastNameIdx >= 0 ? (cells[lastNameIdx] || '').trim() : '';
      rawName = `${fn} ${ln}`.trim();
    }

    if (!isValidEmail(rawEmail)) {
      invalidRows.push({
        rowNumber,
        rawEmail,
        rawCompany,
        reason: 'INVALID_EMAIL',
      });
      if (previewRows.length < 20) {
        previewRows.push({
          rowNumber,
          email: rawEmail || '(empty)',
          company: rawCompany,
          name: rawName || undefined,
          status: 'INVALID_EMAIL',
        });
      }
      return;
    }

    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (seenEmails.has(normalizedEmail)) {
      duplicateCount++;
      if (previewRows.length < 20) {
        previewRows.push({
          rowNumber,
          email: normalizedEmail,
          company: rawCompany,
          name: rawName || undefined,
          status: 'DUPLICATE',
        });
      }
      return;
    }
    seenEmails.add(normalizedEmail);

    if (suppressedEmails.has(normalizedEmail)) {
      suppressedRows.push({
        email: normalizedEmail,
        company: rawCompany,
        name: rawName || undefined,
        website: rawWebsite || undefined,
      });
      if (previewRows.length < 20) {
        previewRows.push({
          rowNumber,
          email: normalizedEmail,
          company: rawCompany,
          name: rawName || undefined,
          status: 'SUPPRESSED',
        });
      }
      return;
    }

    if (!rawCompany) {
      missingCompanyRows.push({
        rowNumber,
        email: normalizedEmail,
        name: rawName || undefined,
        website: rawWebsite || undefined,
      });
      if (previewRows.length < 20) {
        previewRows.push({
          rowNumber,
          email: normalizedEmail,
          company: '',
          name: rawName || undefined,
          status: 'MISSING_COMPANY',
        });
      }
      return;
    }

    validRows.push({
      email: normalizedEmail,
      company: rawCompany,
      name: rawName || undefined,
      website: rawWebsite || undefined,
    });
    if (previewRows.length < 20) {
      previewRows.push({
        rowNumber,
        email: normalizedEmail,
        company: rawCompany,
        name: rawName || undefined,
        status: 'VALID',
      });
    }
  });

  return {
    totalRows: dataRows.length,
    validRows,
    missingCompanyRows,
    invalidRows,
    duplicateCount,
    suppressedRows,
    previewRows,
    headerless,
    warnings,
  };
}

export async function parseRecipientCsvFile(
  file: File,
  suppressedEmails: Set<string> = new Set()
): Promise<CsvParseSummary> {
  if (file.size > MAX_CSV_BYTES) {
    throw new Error(`File is too large (${(file.size / 1024 / 1024).toFixed(2)} MB). Max allowed is 2 MB.`);
  }
  const text = await file.text();
  return parseRecipientCsvText(text, suppressedEmails);
}

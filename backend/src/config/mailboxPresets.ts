export interface MailboxPreset {
  key: 'gmail_ssl' | 'gmail_starttls' | 'outlook' | 'zoho' | 'custom';
  name: string;
  description: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  defaultDailyLimit: number;
  hardMaxDailyCap: number;
  isPersonalGmail: boolean;
  helpNote?: string;
}

export const PERSONAL_GMAIL_MAX_DAILY_CAP = 400;
export const STANDARD_MAX_DAILY_CAP = 1500;
export const DEFAULT_NEW_MAILBOX_DAILY_LIMIT = 30;

export const MAILBOX_PRESETS: MailboxPreset[] = [
  {
    key: 'gmail_ssl',
    name: 'Gmail (App Password — Port 465 SSL)',
    description: 'Recommended for personal @gmail.com or Google Workspace with 2-Step Verification App Password.',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: DEFAULT_NEW_MAILBOX_DAILY_LIMIT,
    hardMaxDailyCap: PERSONAL_GMAIL_MAX_DAILY_CAP,
    isPersonalGmail: true,
    helpNote: 'Requires 2-Step Verification and a 16-character Google App Password (not your regular Google password).',
  },
  {
    key: 'gmail_starttls',
    name: 'Gmail (App Password — Port 587 STARTTLS)',
    description: 'Alternative Gmail SMTP port using STARTTLS.',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: DEFAULT_NEW_MAILBOX_DAILY_LIMIT,
    hardMaxDailyCap: PERSONAL_GMAIL_MAX_DAILY_CAP,
    isPersonalGmail: true,
    helpNote: 'Requires 2-Step Verification and a 16-character Google App Password.',
  },
  {
    key: 'outlook',
    name: 'Microsoft 365 / Outlook',
    description: 'Microsoft 365, Exchange Online, or Outlook.com SMTP with STARTTLS.',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: DEFAULT_NEW_MAILBOX_DAILY_LIMIT,
    hardMaxDailyCap: STANDARD_MAX_DAILY_CAP,
    isPersonalGmail: false,
    helpNote: 'Ensure Authenticated SMTP is enabled for your mailbox in Microsoft 365 Admin Center.',
  },
  {
    key: 'zoho',
    name: 'Zoho Mail',
    description: 'Zoho Mail custom domain or Zoho personal mailbox.',
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.zoho.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: DEFAULT_NEW_MAILBOX_DAILY_LIMIT,
    hardMaxDailyCap: STANDARD_MAX_DAILY_CAP,
    isPersonalGmail: false,
    helpNote: 'Use an App-Specific Password if Two-Factor Authentication is enabled in Zoho.',
  },
  {
    key: 'custom',
    name: 'Custom Domain / cPanel / Generic SMTP',
    description: 'Any standard SMTP/IMAP server (cPanel, Fastmail, Postmark SMTP, custom Postfix/Dovecot, etc.).',
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: DEFAULT_NEW_MAILBOX_DAILY_LIMIT,
    hardMaxDailyCap: STANDARD_MAX_DAILY_CAP,
    isPersonalGmail: false,
  },
];

export function isPersonalGmailAccount(params: {
  presetKey?: string | null;
  smtpHost?: string | null;
  fromEmail?: string | null;
}): boolean {
  if (params.presetKey === 'gmail_ssl' || params.presetKey === 'gmail_starttls') {
    return true;
  }
  const emailLower = (params.fromEmail || '').trim().toLowerCase();
  const hostLower = (params.smtpHost || '').trim().toLowerCase();
  if (
    hostLower === 'smtp.gmail.com' &&
    (emailLower.endsWith('@gmail.com') || emailLower.endsWith('@googlemail.com'))
  ) {
    return true;
  }
  return false;
}

export function getHardDailyLimitCap(params: {
  presetKey?: string | null;
  smtpHost?: string | null;
  fromEmail?: string | null;
  adminMaxDailyLimitOverride?: number | null;
}): number {
  if (
    typeof params.adminMaxDailyLimitOverride === 'number' &&
    params.adminMaxDailyLimitOverride > 0
  ) {
    return params.adminMaxDailyLimitOverride;
  }
  return isPersonalGmailAccount(params)
    ? PERSONAL_GMAIL_MAX_DAILY_CAP
    : STANDARD_MAX_DAILY_CAP;
}

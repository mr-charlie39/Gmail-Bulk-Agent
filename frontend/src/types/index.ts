export type Role = 'ADMIN' | 'USER';
export type AccountStatus = 'ACTIVE' | 'INACTIVE';
export type MailboxStatus = 'ACTIVE' | 'PAUSED' | 'ERROR';

export interface MailboxSummary {
  id: string;
  label: string;
  fromEmail: string;
  status: MailboxStatus;
  sentToday: number;
  dailyLimit: number;
  effectiveDailyLimit?: number;
  imapHost?: string | null;
  imapConfigured?: boolean;
  lastVerifiedAt?: string | null;
  lastError?: string | null;
}

export interface Mailbox {
  id: string;
  userId: string;
  label: string;
  presetKey?: string | null;
  fromEmail: string;
  fromName?: string | null;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  keyVersion: number;
  imapHost?: string | null;
  imapPort?: number | null;
  imapSecure: boolean;
  imapConfigured: boolean;
  dailyLimit: number;
  effectiveDailyLimit: number;
  hardMaxDailyCap: number;
  sentToday: number;
  windowStartedAt: string;
  minDelaySeconds: number;
  maxDelaySeconds: number;
  sendWindowStart: number;
  sendWindowEnd: number;
  timezone: string;
  nextSendAt?: string | null;
  gradualRampEnabled: boolean;
  rampStepPerDay: number;
  adminMaxDailyLimitOverride?: number | null;
  lastImapUid?: number | null;
  lastImapCheckedAt?: string | null;
  status: MailboxStatus;
  lastError?: string | null;
  lastVerifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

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

export interface DnsCheckResult {
  domain: string;
  spf: { found: boolean; record: string | null };
  dmarc: { found: boolean; record: string | null };
  dkim: { found: boolean; matchedSelectors: string[]; selectorsChecked: string[] };
  warnings: string[];
}

export interface User {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  status: AccountStatus;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt?: string | null;
  mailboxes?: MailboxSummary[];
}

export interface AdminUserListItem extends User {
  _count?: {
    campaigns: number;
    sentEmails: number;
    recipients: number;
    generatedEmails?: number;
  };
}

export interface AdminDashboardStats {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  activeMailboxes: number;
  totalMailboxes: number;
  totalCampaigns: number;
  totalGenerated: number;
  totalSent: number;
  totalQueued: number;
  totalFailed: number;
  pendingApprovals: number;
}

export interface AuditLog {
  id: string;
  actorUserId?: string | null;
  actor?: {
    fullName: string;
    email: string;
    role: string;
  } | null;
  action: string;
  targetUserId?: string | null;
  metadata?: any;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
}

export interface AdminMailbox extends Mailbox {
  employeeName: string;
  employeeLoginEmail: string;
  employeeStatus: AccountStatus;
}

export interface AdminCampaignOverview {
  id: string;
  name: string;
  description?: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  createdAt: string;
  user: {
    fullName: string;
    email: string;
  };
  _count: {
    generatedEmails: number;
    sentEmails: number;
  };
}

export interface Recipient {
  id: string;
  email: string;
  name?: string | null;
  firstName?: string;
  lastName?: string;
  company?: string | null;
  industry?: string | null;
  website?: string | null;
  jobTitle?: string;
  category?: string | null;
  customData?: Record<string, any>;
  status: string;
  createdAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  description?: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  promptTemplate?: string;
  subjectTemplate?: string;
  createdAt: string;
  _count?: {
    generatedEmails?: number;
    sentEmails?: number;
    emailMessages?: number;
  };
}

export interface SendProgressSummary {
  campaignId: string | null;
  totalGenerated: number;
  inFlight: number;
  completed: number;
  statusCounts: Record<string, number>;
  sentCounts: Record<string, number>;
  followUps: Record<string, number>;
}

export interface EmailMessage {
  id: string;
  campaignId?: string;
  campaign?: Campaign;
  recipientId: string;
  recipient: Recipient;
  mailboxId?: string | null;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  status:
    | 'DRAFT'
    | 'QUALITY_CHECKED'
    | 'APPROVED'
    | 'QUEUED'
    | 'SENDING'
    | 'SMTP_ACCEPTED'
    | 'SENT'
    | 'FAILED'
    | 'BOUNCED'
    | 'REPLIED'
    | 'CANCELLED'
    | 'PENDING_APPROVAL'
    | 'REJECTED';
  rejectionReason?: string;
  slopScore?: number;
  slopClean?: boolean;
  slopReport?: string;
  messageId?: string;
  threadId?: string;
  sentAt?: string;
  repliedAt?: string;
  bouncedAt?: string;
  bounceReason?: string;
  errorMessage?: string;
  approvedAt?: string;
  approvedBy?: string;
  editedManually?: boolean;
  attachments?: Array<{
    attachment: AttachmentItem;
  }>;
  errorLog?: string;
  createdAt: string;
  updatedAt: string;
  events?: {
    id: string;
    type: string;
    metadata: any;
    timestamp: string;
  }[];
}

export interface AttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storagePath: string;
  createdAt: string;
}

export interface AttachmentConfig {
  enabled: boolean;
  maxFiles: number;
  maxTotalBytes: number;
  allowedExtensions: string[];
  allowedMimeTypes: string[];
}

export interface SendReadiness {
  ready: boolean;
  mailboxConnected: boolean;
  healthy: boolean;
  activeMailboxCount: number;
  totalMailboxCount: number;
  primaryMailbox: {
    id: string;
    label: string;
    email: string;
    status: string;
    lastError?: string | null;
    sentToday: number;
    dailyLimit: number;
  } | null;
  dailyCapRemaining: number;
  approvedCount: number;
  queuedCount: number;
  code: string | null;
  reason: string | null;
}

export interface BulkCreateResult {
  campaign: Campaign;
  createdCount: number;
  skippedSuppressed: Array<{ id: string; email: string; company?: string | null }>;
  skippedMissingCompany: Array<{ id: string; email: string }>;
  idempotentReplay: boolean;
}

export interface UserProfile {
  id: string;
  userId: string;
  fullName: string;
  professionalTitle?: string;
  location?: string;
  shortBio?: string;
  skills?: string;
  servicesOffered?: string;
  portfolioUrl?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  signature?: string;
  writingStyle?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EmailTemplate {
  id: string;
  key?: string;
  name: string;
  category: string;
  description?: string;
  subjectTemplate: string;
  openingSentence?: string;
  reasonForContact: string;
  relevantService: string;
  portfolioInfo?: string;
  naturalClosing?: string;
  isCustom?: boolean;
}

export interface SlopMonsterResult {
  score: number;
  clean: boolean;
  wordCount: number;
  flagsByCategory: {
    vocab: number;
    phrases: number;
    punctuation: number;
    rhythm: number;
    proof: number;
  };
  totalFlags: number;
  rawReport: string;
}

export interface AnalyticsOverview {
  kpis: {
    totalEmails: number;
    sent: number;
    queued: number;
    sending: number;
    pending: number;
    approved: number;
    rejected: number;
    failed: number;
    bounced: number;
    replied: number;
    totalRecipients: number;
    campaigns: number;
    approvalRate: number;
  };
  mailboxSummary: {
    totalCount: number;
    activeCount: number;
    imapConfiguredCount: number;
    totalSentToday: number;
    totalDailyLimit: number;
    mailboxes: MailboxSummary[];
  };
  recentActivity: EmailMessage[];
}

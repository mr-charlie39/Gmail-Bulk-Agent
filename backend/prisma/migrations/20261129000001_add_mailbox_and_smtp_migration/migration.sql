-- Additive, data-preserving migration for SMTP Mailboxes, Queue states, and Message-ID normalization.
-- Legacy GmailConnection table and SentEmail.gmailMessageId/gmailThreadId columns are intentionally retained
-- until the separate destructive cleanup migration is approved and applied.
--
-- ROLLBACK NOTES (run manually only if reverting before Phase 7 cleanup):
--   UPDATE "SentEmail" SET "status" = 'GMAIL_ACCEPTED' WHERE "status" = 'SMTP_ACCEPTED';
--   UPDATE "GeneratedEmail" SET "status" = 'GMAIL_ACCEPTED' WHERE "status" = 'SMTP_ACCEPTED';
--   UPDATE "GeneratedEmail" SET "approvalStatus" = 'GMAIL_ACCEPTED' WHERE "approvalStatus" = 'SMTP_ACCEPTED';
--   ALTER TABLE "SentEmail" ALTER COLUMN "status" SET DEFAULT 'GMAIL_ACCEPTED';
--   ALTER TABLE "FollowUp" DROP COLUMN IF EXISTS "generatedEmailId", DROP COLUMN IF EXISTS "sentEmailId", DROP COLUMN IF EXISTS "subject", DROP COLUMN IF EXISTS "body", DROP COLUMN IF EXISTS "sentAt", DROP COLUMN IF EXISTS "cancelReason", DROP COLUMN IF EXISTS "errorMessage";
--   ALTER TABLE "SentEmail" DROP CONSTRAINT IF EXISTS "SentEmail_mailboxId_fkey", DROP COLUMN IF EXISTS "mailboxId", DROP COLUMN IF EXISTS "messageId", DROP COLUMN IF EXISTS "threadId", DROP COLUMN IF EXISTS "repliedAt", DROP COLUMN IF EXISTS "replyMessageId", DROP COLUMN IF EXISTS "bouncedAt", DROP COLUMN IF EXISTS "bounceReason";
--   ALTER TABLE "GeneratedEmail" DROP CONSTRAINT IF EXISTS "GeneratedEmail_mailboxId_fkey", DROP COLUMN IF EXISTS "mailboxId", DROP COLUMN IF EXISTS "errorMessage", DROP COLUMN IF EXISTS "queuedAt", DROP COLUMN IF EXISTS "sendingStartedAt";
--   DROP TABLE IF EXISTS "ImapProcessedMessage";
--   DROP TABLE IF EXISTS "Mailbox";
--   DROP TYPE IF EXISTS "MailboxStatus";

-- CreateEnum
CREATE TYPE "MailboxStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ERROR');

-- CreateTable
CREATE TABLE "Mailbox" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "presetKey" TEXT,
    "fromEmail" TEXT NOT NULL,
    "fromName" TEXT,
    "smtpHost" TEXT NOT NULL,
    "smtpPort" INTEGER NOT NULL,
    "smtpSecure" BOOLEAN NOT NULL DEFAULT true,
    "smtpUsername" TEXT NOT NULL,
    "encryptedPassword" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "imapHost" TEXT,
    "imapPort" INTEGER,
    "imapSecure" BOOLEAN NOT NULL DEFAULT true,
    "dailyLimit" INTEGER NOT NULL DEFAULT 30,
    "sentToday" INTEGER NOT NULL DEFAULT 0,
    "windowStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "minDelaySeconds" INTEGER NOT NULL DEFAULT 30,
    "maxDelaySeconds" INTEGER NOT NULL DEFAULT 120,
    "sendWindowStart" INTEGER NOT NULL DEFAULT 8,
    "sendWindowEnd" INTEGER NOT NULL DEFAULT 18,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "nextSendAt" TIMESTAMP(3),
    "gradualRampEnabled" BOOLEAN NOT NULL DEFAULT false,
    "rampStepPerDay" INTEGER NOT NULL DEFAULT 10,
    "adminMaxDailyLimitOverride" INTEGER,
    "lastImapUid" INTEGER,
    "lastImapUidValidity" TEXT,
    "lastImapCheckedAt" TIMESTAMP(3),
    "status" "MailboxStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastError" TEXT,
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Mailbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImapProcessedMessage" (
    "id" TEXT NOT NULL,
    "mailboxId" TEXT NOT NULL,
    "uidValidity" TEXT NOT NULL,
    "messageUid" INTEGER NOT NULL,
    "messageId" TEXT,
    "kind" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImapProcessedMessage_pkey" PRIMARY KEY ("id")
);

-- AlterTable: GeneratedEmail (additive)
ALTER TABLE "GeneratedEmail"
    ADD COLUMN IF NOT EXISTS "mailboxId" TEXT,
    ADD COLUMN IF NOT EXISTS "errorMessage" TEXT,
    ADD COLUMN IF NOT EXISTS "queuedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "sendingStartedAt" TIMESTAMP(3);

-- AlterTable: SentEmail (additive)
ALTER TABLE "SentEmail"
    ADD COLUMN IF NOT EXISTS "mailboxId" TEXT,
    ADD COLUMN IF NOT EXISTS "messageId" TEXT,
    ADD COLUMN IF NOT EXISTS "threadId" TEXT,
    ADD COLUMN IF NOT EXISTS "repliedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "replyMessageId" TEXT,
    ADD COLUMN IF NOT EXISTS "bouncedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "bounceReason" TEXT;

ALTER TABLE "SentEmail"
    ALTER COLUMN "status" SET DEFAULT 'SMTP_ACCEPTED';

-- AlterTable: FollowUp (additive)
ALTER TABLE "FollowUp"
    ADD COLUMN IF NOT EXISTS "generatedEmailId" TEXT,
    ADD COLUMN IF NOT EXISTS "sentEmailId" TEXT,
    ADD COLUMN IF NOT EXISTS "subject" TEXT,
    ADD COLUMN IF NOT EXISTS "body" TEXT,
    ADD COLUMN IF NOT EXISTS "sentAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "cancelReason" TEXT,
    ADD COLUMN IF NOT EXISTS "errorMessage" TEXT;

-- Data migration: copy legacy Gmail IDs and rename GMAIL_ACCEPTED -> SMTP_ACCEPTED
UPDATE "SentEmail"
SET
    "messageId" = COALESCE("messageId", "gmailMessageId"),
    "threadId" = COALESCE("threadId", "gmailThreadId")
WHERE "gmailMessageId" IS NOT NULL OR "gmailThreadId" IS NOT NULL;

UPDATE "SentEmail" SET "status" = 'SMTP_ACCEPTED' WHERE "status" = 'GMAIL_ACCEPTED';
UPDATE "GeneratedEmail" SET "status" = 'SMTP_ACCEPTED' WHERE "status" = 'GMAIL_ACCEPTED';
UPDATE "GeneratedEmail" SET "approvalStatus" = 'SMTP_ACCEPTED' WHERE "approvalStatus" = 'GMAIL_ACCEPTED';

-- CreateIndex
CREATE INDEX "Mailbox_userId_idx" ON "Mailbox"("userId");
CREATE INDEX "Mailbox_userId_status_idx" ON "Mailbox"("userId", "status");
CREATE INDEX "ImapProcessedMessage_mailboxId_idx" ON "ImapProcessedMessage"("mailboxId");
CREATE UNIQUE INDEX "ImapProcessedMessage_mailboxId_uidValidity_messageUid_key" ON "ImapProcessedMessage"("mailboxId", "uidValidity", "messageUid");
CREATE INDEX "GeneratedEmail_userId_status_idx" ON "GeneratedEmail"("userId", "status");
CREATE INDEX "GeneratedEmail_campaignId_status_idx" ON "GeneratedEmail"("campaignId", "status");
CREATE INDEX "SentEmail_userId_sentAt_idx" ON "SentEmail"("userId", "sentAt");
CREATE INDEX "SentEmail_mailboxId_sentAt_idx" ON "SentEmail"("mailboxId", "sentAt");
CREATE INDEX "SentEmail_messageId_idx" ON "SentEmail"("messageId");
CREATE INDEX "SentEmail_recipientId_idx" ON "SentEmail"("recipientId");
CREATE INDEX "FollowUp_userId_status_idx" ON "FollowUp"("userId", "status");
CREATE INDEX "FollowUp_recipientId_status_idx" ON "FollowUp"("recipientId", "status");

-- AddForeignKey
ALTER TABLE "Mailbox" ADD CONSTRAINT "Mailbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImapProcessedMessage" ADD CONSTRAINT "ImapProcessedMessage_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GeneratedEmail" ADD CONSTRAINT "GeneratedEmail_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SentEmail" ADD CONSTRAINT "SentEmail_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox"("id") ON DELETE SET NULL ON UPDATE CASCADE;

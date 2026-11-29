-- DESTRUCTIVE CLEANUP MIGRATION — DO NOT APPLY WITHOUT EXPLICIT OWNER APPROVAL
--
-- Purpose: Drops the legacy GmailConnection table and the legacy SentEmail.gmailMessageId
-- and SentEmail.gmailThreadId columns AFTER Migration 1 (20261129000001_add_mailbox_and_smtp_migration)
-- has been deployed and verified in production.
--
-- Pre-flight check before applying:
--   1. Confirm all rows in "SentEmail" have been backfilled into "messageId" / "threadId".
--   2. Confirm all active users have migrated to SMTP "Mailbox" records.
--   3. Take a PostgreSQL snapshot/backup before running `prisma migrate deploy`.
--
-- ROLLBACK NOTES:
--   Because DROP TABLE and DROP COLUMN destroy legacy data once executed, restore from
--   your pre-migration PostgreSQL backup/snapshot if rollback is needed, or recreate the
--   empty structures with:
--     ALTER TABLE "SentEmail" ADD COLUMN "gmailMessageId" TEXT, ADD COLUMN "gmailThreadId" TEXT;
--     UPDATE "SentEmail" SET "gmailMessageId" = "messageId", "gmailThreadId" = "threadId";
--     CREATE TABLE "GmailConnection" (
--       "id" TEXT NOT NULL,
--       "userId" TEXT NOT NULL,
--       "gmailAddress" TEXT NOT NULL,
--       "encryptedRefreshToken" TEXT NOT NULL,
--       "iv" TEXT NOT NULL,
--       "authTag" TEXT NOT NULL,
--       "tokenVersion" INTEGER NOT NULL DEFAULT 1,
--       "connected" BOOLEAN NOT NULL DEFAULT true,
--       "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
--       "updatedAt" TIMESTAMP(3) NOT NULL,
--       CONSTRAINT "GmailConnection_pkey" PRIMARY KEY ("id")
--     );
--     CREATE UNIQUE INDEX "GmailConnection_userId_key" ON "GmailConnection"("userId");
--     ALTER TABLE "GmailConnection" ADD CONSTRAINT "GmailConnection_userId_fkey"
--       FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SentEmail"
    DROP COLUMN IF EXISTS "gmailMessageId",
    DROP COLUMN IF EXISTS "gmailThreadId";

DROP TABLE IF EXISTS "GmailConnection";

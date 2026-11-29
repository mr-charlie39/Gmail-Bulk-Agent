-- Additive migration for Attachment, EmailAttachment, Campaign bulk-composer fields,
-- and GeneratedEmail.editedManually.
-- NOTE: Take a PostgreSQL backup before applying in production.
--
-- ROLLBACK NOTES:
--   DROP TABLE IF EXISTS "EmailAttachment";
--   DROP TABLE IF EXISTS "Attachment";
--   ALTER TABLE "GeneratedEmail" DROP COLUMN IF EXISTS "editedManually";
--   DROP INDEX IF EXISTS "Campaign_userId_clientRequestId_key";
--   ALTER TABLE "Campaign"
--     DROP COLUMN IF EXISTS "concern",
--     DROP COLUMN IF EXISTS "bodyTemplate",
--     DROP COLUMN IF EXISTS "clientRequestId";

ALTER TABLE "Campaign"
    ADD COLUMN IF NOT EXISTS "concern" TEXT,
    ADD COLUMN IF NOT EXISTS "bodyTemplate" TEXT,
    ADD COLUMN IF NOT EXISTS "clientRequestId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Campaign_userId_clientRequestId_key"
    ON "Campaign"("userId", "clientRequestId");

ALTER TABLE "GeneratedEmail"
    ADD COLUMN IF NOT EXISTS "editedManually" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "Attachment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Attachment_userId_idx" ON "Attachment"("userId");

ALTER TABLE "Attachment"
    ADD CONSTRAINT "Attachment_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "EmailAttachment" (
    "generatedEmailId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,

    CONSTRAINT "EmailAttachment_pkey" PRIMARY KEY ("generatedEmailId", "attachmentId")
);

CREATE INDEX IF NOT EXISTS "EmailAttachment_attachmentId_idx" ON "EmailAttachment"("attachmentId");

ALTER TABLE "EmailAttachment"
    ADD CONSTRAINT "EmailAttachment_generatedEmailId_fkey"
    FOREIGN KEY ("generatedEmailId") REFERENCES "GeneratedEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmailAttachment"
    ADD CONSTRAINT "EmailAttachment_attachmentId_fkey"
    FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

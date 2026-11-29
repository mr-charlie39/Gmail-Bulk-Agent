# IMPLEMENTATION_PROGRESS.md — Email Outreach Agent

**Last updated:** 29 November 2026 (SMTP Mailboxes, pg-boss Queue, IMAP Poller, Unsubscribe & OAuth Removal implemented)
**Architecture:** Multi-user RBAC (JWT), Per-User SMTP Mailboxes (Nodemailer + AES-256-GCM), pg-boss on PostgreSQL (no Redis), IMAP Bounce/Reply Poller (`imapflow` + `mailparser`), Option A Always-On Worker

## Rules for updating this file

1. Statuses allowed: `pending`, `in progress`, `blocked`, `verified complete`. Nothing else.
2. `verified complete` requires **every** acceptance criterion to be met **with evidence** recorded in §3. Criteria that need unavailable services or credentials are recorded as **UNVERIFIED**.
3. Update this file in the same change set as the code it describes.
4. Never paste secrets, tokens or real personal data here.
5. Record what was **not** run as clearly as what was.

---

## 1. Migration & Feature Status

| Phase | Scope | Status | Blocker / Notes |
|---|---|---|---|
| Phase 1 | Prisma `Mailbox`, `ImapProcessedMessage`, `SentEmail`/`GeneratedEmail` columns, `GMAIL_ACCEPTED -> SMTP_ACCEPTED`, additive migration `20261129000001_add_mailbox_and_smtp_migration` | **in progress** | `prisma generate` & typechecks verified; live DB `prisma migrate deploy` UNVERIFIED (remote DB unreachable in sandbox) |
| Phase 2 | `/api/user/mailboxes` CRUD, presets, SSRF guard, DNS SPF/DKIM/DMARC check, Nodemailer `verify()`, rate limit, audit log | **verified complete** (unit + typecheck) | Live external SMTP test against real Gmail/M365/Zoho credentials UNVERIFIED (requires user credentials) |
| Phase 3 | `MailSenderService` (pooled transports, `List-Unsubscribe`, `Message-ID`), HMAC public `/api/unsubscribe`, SMTP error classifier | **verified complete** (unit + local SMTP integration) | Real-world provider deliverability placement UNVERIFIED |
| Phase 4 | `pg-boss` `"email-send"` queue, `APPROVED -> QUEUED -> SENDING -> SMTP_ACCEPTED \| FAILED`, pacing/window/daily caps, FollowUp execution, Option A `worker.ts` | **in progress** | Full live Postgres `pg-boss` worker crash/restart test (`A-4`) UNVERIFIED against live DB (remote DB unreachable in sandbox) |
| Phase 5 | `ImapPollerService` (`imapflow` + `mailparser`), bounce/reply matching, idempotent `ImapProcessedMessage`, follow-up cancellation | **in progress** | Live IMAP server test UNVERIFIED (no IMAP server credentials in sandbox; bounce/reply classifier unit-tested) |
| Phase 6 | Frontend `Mailboxes`, `AdminMailboxes`, live queue progress on `Campaigns` & `ApprovalQueue`, OAuth UI removal | **verified complete** (typecheck + Vite build) | Visual browser E2E against running API/DB UNVERIFIED |
| Phase 7 | Delete `googleapis`/`bullmq`/`ioredis`/Google OAuth files/`?token=` auth; update docs/CI/Docker; separate destructive migration `20261129000002_drop_legacy_gmail_connection` | **in progress** | Destructive drop migration intentionally requires explicit owner approval after deploying & verifying Migration 1 |

---

## 2. Decisions & Migrations

- **Worker Hosting:** Option A — Always-on worker process (`backend/src/worker.ts`, `npm run worker`) for Railway/Render/Fly/Docker, with shared job/poll functions (`EmailQueueService.processJob`, `ImapPollerService.pollAllMailboxes`) ready for a future Option B cron wrapper if needed.
- **Migration 1 (Additive, data-preserving):** `backend/prisma/migrations/20261129000001_add_mailbox_and_smtp_migration/migration.sql`
- **Migration 2 (Destructive, requires approval):** `backend/prisma/migrations/20261129000002_drop_legacy_gmail_connection/migration.sql`

---

## 3. Verification Log (append-only)

| Date | Scope | Command / Activity | Result | Not Verified |
|---|---|---|---|---|
| 27 Nov 2026 | F00 | `npm --prefix backend test`, `npm --prefix frontend run build`, `prisma migrate deploy` | **PASS** | Staging preview CORS/rate-limit |
| 29 Nov 2026 | Phases 1–7 | `npm --prefix backend run typecheck`, `npm --prefix frontend run typecheck`, `npm --prefix frontend run build`, `npm --prefix backend test` | **PASS** (see test summary in latest run) | Live PostgreSQL `prisma migrate deploy`, live `test:security`, live `pg-boss` worker restart, external Gmail/IMAP credentials |

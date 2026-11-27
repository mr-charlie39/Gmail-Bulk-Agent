# IMPLEMENTATION_PROGRESS.md — Gmail Bulk Agent

**Last updated:** 27 November 2026 (F00 foundation & hardening implemented; F01+ awaiting owner decisions & credentials)
**Repository / baseline commit:** https://github.com/mr-charlie39/Gmail-Bulk-Agent @ `8257486`
**Master plan:** `COMPLETE_IMPLEMENTATION_PACK.md` (Part 2) · **Coding prompt:** `COMPLETE_IMPLEMENTATION_PACK.md` (Part 1)

## Rules for updating this file

1. Statuses allowed: `pending`, `in progress`, `blocked`, `verified complete`. Nothing else.
2. `verified complete` requires **every** acceptance criterion in the feature file to be met **with evidence** recorded in §5 (command, date, result). Criteria that need unavailable services or credentials are recorded as **UNVERIFIED** and keep the feature at `in progress` (or `blocked` if nothing else can proceed).
3. Update this file in the same change set as the code it describes.
4. Never paste secrets, tokens or real personal data here.
5. Record what was **not** run as clearly as what was.

---

## 1. Feature status

| ID | Feature | Status | Depends on | Blocker / required user action | Verification | Remaining work |
|---|---|---|---|---|---|---|
| — | Assessment and documentation pack | **verified complete** (documentation only) | — | — | Read-only repository inspection and official-doc checks recorded in plan §1 | — |
| F00 | Foundation, hardening and CI | **in progress** | — | Staging DB `prisma migrate` rehearsal & staging CORS/rate-limit check require staging DB/Vercel env (UNVERIFIED) | Local `npm test` (F00 A-2, A-3, A-4), `npm run build` (both packages), secret grep | Staging `prisma migrate deploy` + live preview CORS check |
| F01 | Clerk authentication and authorisation | **blocked** | F00, OD-14 | **OD-14 written confirmation** (data reset); Clerk keys (`CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`, `VITE_CLERK_PUBLISHABLE_KEY`); OD-06, OD-09, OD-12 | Not started | All of F01 §11 |
| F02 | Company onboarding profile | **blocked** | F01 | OD-01 (“capitle” field); approve field list; decide P-02 | Not started | All of F02 §11 |
| F04 | Gmail OAuth security | **blocked** | F01 | Google Cloud staging project + OAuth client; redirect URIs; legal pages for later verification | Not started | All of F04 §11 |
| F07 | Unsubscribe and suppression | **blocked** | F00 | OD-11 (legal footer wording); OD-05; `UNSUBSCRIBE_TOKEN_SECRET`; public API domain | Not started | All of F07 §11 |
| F05 | Reliable sending | **blocked** | F01, F02, F04, F07 | P-01 cap values; OD-03 (Vercel plan); verify Vercel function duration for chosen plan | Not started | All of F05 §11 |
| F06 | Scheduled sending | **blocked** | F05 | OD-03 (**Vercel Pro**); OD-10 values; cron syntax confirmation | Not started | All of F06 §11 |
| F03 | Roles, admin console, content oversight | **blocked** | F01, F02, F05 | Approve permission matrix; OD-02 admin feature list; disclosure wording (OD-11) | Not started | All of F03 §11 |
| F08 | Privacy, retention, deletion, legal pages | **blocked** | F01, F03, F04 | OD-04 retention values; OD-11 legal text; contact address | Not started | All of F08 §11 |
| F09 | Composition and recipient-data clean-up | **pending** | F00 | OD-08 product name (needed only for the branding step) | Not started | All of F09 §11 |
| F10 | Observability, accessibility, release | **pending** | all | P-06 vendor; domains; Pro plan; Google verification status | Not started | All of F10 §11 |

---

## 2. Owner decisions register

| ID | Question | Status | Answer / date |
|---|---|---|---|
| OD-01 | Meaning of the “capitle” field | **open** | |
| OD-02 | Complete list of admin features | **open** (default: plan §3.2) | |
| OD-03 | Vercel plan | **open** (recommended: Pro) | |
| OD-04 | Retention values | **open** | |
| OD-05 | Unsubscribe scope (per-sender / platform-wide) | **open** | |
| OD-06 | Clerk sign-in methods | **open** | |
| OD-07 | Abuse controls P-01 / P-02 | **open** | |
| OD-08 | Product name / branding | **open** | |
| OD-09 | Custom domains | **open** | |
| OD-10 | Scheduling limits and missed-run rule | **open** | |
| OD-11 | Legal pages and jurisdiction advice | **open** | |
| OD-12 | First admin identity | **open** | |
| OD-13 | Keep or retire Docker | **open** | |
| OD-14 | **Written confirmation that live data may be destroyed** | **open — critical gate** | |
| P-01…P-07 | Proposals (plan §2.3) | **open** | |

---

## 3. Verification log (append-only)

| Date | Feature | Command / activity | Result | Evidence | Not verified |
|---|---|---|---|---|---|
| 27 Nov 2026 | Baseline | `npm --prefix backend run build`, `npm --prefix frontend run build` at `8257486` | **PASS** | Both `tsc` and `vite build` succeeded | `test:security` (needs live DB), lint/unit tests |
| 27 Nov 2026 | F00 | Hardening, baseline migration SQL, env validation, CORS allow-list, 5xx redaction, request IDs, CI workflow | **PASS (local + DB)** | `npm --prefix backend test` (3/3), `npm --prefix frontend run build`, `npx prisma migrate deploy` applied `00000000000000_baseline` | Staging Vercel preview CORS/IP rate-limit check |

---

## 4. Open risks and blockers (live)

1. **OD-14 unanswered:** blocks F01 and everything after it. Do not reset any database without a fresh, explicit, written instruction naming the target database.
2. **Clerk keys & Google Cloud staging credentials** not yet supplied in environment.
3. **Vercel plan:** per-minute scheduling needs Pro; Hobby is daily-only and non-commercial.

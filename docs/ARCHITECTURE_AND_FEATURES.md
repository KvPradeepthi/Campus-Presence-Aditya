# Campus Presence — Architecture, API, Database & Deployment Guide

## 1. System Architecture

Campus Presence is a React 19 + TypeScript single-page application served by Vite/Vercel (Node.js `>=24`), backed by Supabase (PostgreSQL, Auth, Realtime, `pg_cron`) and Vercel Serverless Functions (`/api/*`).

- **Frontend (`src/`)**: React 19, React Router 8, TanStack Query 5, Tailwind CSS 4, Radix UI, Motion 15, Recharts 3, ExcelJS, PapaParse.
- **Serverless API (`api/`)**:
  - `POST /api/auth/request-otp` — Fail-closed rate-limited, anti-enumeration OTP dispatch (with decoy challenge rows for unmatched IDs and persistent `email_outbox` queuing dispatched via `@vercel/functions` `waitUntil`) against `student_registry` / `employee_registry`.
  - `POST /api/auth/verify-otp` — Uniform failure response backed by row-locked `service_verify_otp_challenge` PostgreSQL RPC, 10-min TTL, max 5 attempts, single-use completion token.
  - `POST /api/auth/complete` — Consumes completion token to create an account using authoritative registry fields or reset/recover passwords (revoking old sessions).
  - `POST /api/auth/recovery-request` — Logs administrator-assisted verification/recovery requests (fail-closed rate limits per trusted IP and identifier).
  - `POST /api/chat` — Ask Campus assistant using deterministic DB lookups + direct Google Gemini (`@google/genai`) tool calling under caller RLS.
  - `POST /api/support/report` — Submits user problem reports to `public.problem_reports` with honeypot, deduplication, and fail-closed anonymous anti-spam caps.
  - `GET / POST /api/internal/process-outbox` — `CRON_SECRET`-authenticated background worker triggered by Vercel Cron (`*/5 * * * *`) to retry failed OTP emails with backoff, recover stale locks, and mark expired/exhausted outbox jobs failed.

## 2. Database Schema Highlights (`supabase/migrations/`)

Apply all migrations in ascending timestamp order:
1. `20261206000100_core_schema.sql` — University structure, profiles, roles, employee registry, presence status/history, placement programs, rosters, sessions, notifications, audit logs, rate limits.
2. `20261206000200_identity_and_rls.sql` — Authorization helpers, `handle_new_auth_user()`, RLS policies across all tables.
3. `20261206000300_functions_realtime_cron.sql` — Status RPCs, expiry logic, directory/placement views (`security_invoker`), roster import, attendance marking, Realtime publication, `pg_cron` daily reset.
4. `20261206000400_registration.sql` — Anonymous rate limits, admin password reset, admin official link.
5. `20261206000500_programs_creator_read.sql` — Creator select policy for programs.
6. `20261206000600_rate_limit_fix.sql` — Bucket disambiguation fix in `check_rate_limit`.
7. `20261206000700_calendar_and_presence.sql` — Durations, status notes, `official_events`, 1-minute `presence_tick`.
8. `20261206000800_self_service_linking.sql` — Claim/release profile, operator list/remove, `get_my_context`.
9. `20261206000900_delete_my_account.sql` — Audited `delete_my_account` with last-admin protection.
10. `20261206001000_officials_run_placements.sql` — Official placement program ownership & privacy.
11. `20261208000100_identity_verification_and_hardening.sql` — `student_registry`, `identity_verification_challenges`, `account_recovery_requests`, `problem_reports`, verified email columns on `profiles`, `notify_email` preference, hardened `claim_faculty_profile()`, locked `register_account` & `operator_add_official`, service-role verified registration/reset RPCs, `admin_import_student_registry`, `admin_import_employee_registry`, and `delete_placement_program`.
12. `20261208000200_authoritative_registry_and_otp_hardening.sql` — `is_decoy` challenge support, authoritative registry enforcement in both `service_create_verified_account` and `handle_new_auth_user`, column-level `profiles` update restriction (`contact_email`, `avatar_url` only), and `admin_update_profile_identity` audited correction RPC.
13. `20261208000300_atomic_otp_fail_closed_and_email_outbox.sql` — Row-locked `service_verify_otp_challenge` RPC, constant-time `_const_time_hex_eq`, persistent `email_outbox` table, and atomic claim/completion RPCs.
14. `20261208000400_outbox_recovery_and_dedup.sql` — Unique partial index on `email_outbox(challenge_id)`, stale exhausted-attempt recovery, idempotent `service_complete_email_outbox`, and expired challenge guards.
15. `20261208000500_outbox_encryption_retention_and_worker.sql` — AES-256-GCM `encrypted_payload` support on `email_outbox`, nullable & auto-scrubbed plaintext columns on completion/failure, `verified_at IS NULL` claim requirement, stale-lock attempt preservation (`stale_recoveries`), and independent `pg_cron` daily `service_cleanup_email_outbox(7)` job.
16. `20261208000600_outbox_preflight_backoff.sql` — Adds `preflight_failures` tracking and `p_schedule_backoff` support to `service_complete_email_outbox` so preflight DB lookup errors schedule exponential backoff without consuming delivery attempts.

## 3. Registry Import Templates

Administrators can import verified student and employee records in **Admin Console → Student registry / Employee registry**:

- **Student Registry Columns**: `Roll No`, `Full Name`, `Institutional Email`, `Department` (optional), `Year` (optional), `Section` (optional).
- **Employee Registry Columns**: `Employee ID`, `Full Name`, `Institutional Email`, `Eligible Role` (`official` or `operator`), `Department` (optional), `Faculty External Key` (optional, e.g. `aec:1067`), `Can Manage Placements` (`true`/`false`), `Auto Link` (`true`/`false`).

## 4. Deployment Checklist

1. **Runtime**: Use **Node.js 24** in Vercel Project Settings and local development.
2. **Supabase**:
   - Run all 16 migrations in `supabase/migrations/` up to `20261208000600_outbox_preflight_backoff.sql`.
   - Enable `pg_cron` and `pgcrypto` extensions (already referenced in migrations).
   - Seed initial schools/departments (or `demo_seed.sql` for non-production demo environments only).
   - Ensure at least one verified administrator account exists in `public.user_roles` (`role = 'admin'`).
3. **Email Provider & Scheduled Outbox Retries**:
   - Configure `RESEND_API_KEY` (recommended; supports `Idempotency-Key` deduplication) or `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS`, and set `EMAIL_FROM`. *(Note: unlike Resend HTTP idempotency, standard SMTP lacks protocol-level deduplication, so a crash right after SMTP `250 OK` and before Postgres `sent` commit can produce a duplicate email upon stale-lock recovery.)*
   - Generate and set `OUTBOX_ENCRYPTION_KEY` (32+ chars; `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) and `CRON_SECRET` (32+ chars) in Vercel server environment variables.
   - **Vercel Cron Plan Compatibility**: `vercel.json` defines `"schedule": "*/5 * * * *"` for `GET /api/internal/process-outbox`, which requires a Vercel plan supporting sub-daily cron execution (Pro/Enterprise) and will fail validation on Vercel Hobby. On Vercel Hobby, update `"schedule"` in `vercel.json` to `"0 0 * * *"` or configure an external scheduler to send `GET /api/internal/process-outbox` with `Authorization: Bearer <CRON_SECRET>`.
4. **Google Gemini**:
   - Obtain a Google AI Studio / Gemini API key and set `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-2.5-flash` in Vercel server environment variables.
5. **Vercel Environment Variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (Server-only, encrypted)
   - `OTP_HMAC_SECRET` (Server-only, 32+ random characters)
   - `OUTBOX_ENCRYPTION_KEY` (Server-only, 32+ random characters / 64 hex chars)
   - `CRON_SECRET` (Server-only, 32+ random characters for `/api/internal/process-outbox`)
   - `GEMINI_API_KEY` (Server-only)
   - `GEMINI_MODEL` (`gemini-2.5-flash`)
   - `EMAIL_FROM` + `RESEND_API_KEY` (or `SMTP_*`)
6. **Import Institutional Registries**:
   - Sign in as Admin, import the real Student Registry and Employee Registry CSV/Excel files before opening registration to campus users.

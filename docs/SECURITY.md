# Security Model & Audit Summary

## Core Security Controls

1. **Zero Secrets in Browser Bundles**
   - Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are exposed via `VITE_` prefixes.
   - `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HMAC_SECRET`, `OUTBOX_ENCRYPTION_KEY`, `CRON_SECRET`, `GEMINI_API_KEY`, `RESEND_API_KEY`, and `SMTP_PASS` are strictly server-side environment variables used only inside Vercel Functions (`/api/*`).

2. **Institutional Identity Verification (OTP + Authoritative Registry)**
   - Public unauthenticated `register_account` RPC execution is **revoked** from `anon` and `authenticated`.
   - The `handle_new_auth_user()` Postgres trigger enforces `raw_app_meta_data.identity_verified = true` and pulls `full_name`, `department`, `academic_year`, and `section` strictly from `student_registry` / `employee_registry`, blocking direct `/auth/v1/signup` bypasses and metadata spoofing.
   - `service_create_verified_account` ignores client-supplied name/academic fields and enforces active registry membership and `eligible_role`.
   - Non-admin users can update **only** `contact_email` and `avatar_url` on `public.profiles` (enforced via PostgreSQL column-level grants); only administrators can correct names or academic classification via `admin_update_profile_identity`.
   - Admin accounts can never be self-registered (`account_type` enum excludes `'admin'`).
   - 6-digit OTPs are generated with `crypto.randomInt`, stored only as salted HMAC-SHA256 hashes using a mandatory `>= 32`-character `OTP_HMAC_SECRET` in `public.identity_verification_challenges` (no client RLS policies), expire in 10 minutes, enforce a 60-second resend cooldown, and lock after 5 failed attempts.
   - **Zero Enumeration, Atomic Concurrency & Encrypted Non-Blocking Outbox**:
     - `POST /api/auth/request-otp` creates real decoy rows (`is_decoy = true`) for unmatched IDs and encrypts valid OTP payloads (`to`, `subject`, `text`, `html`) with AES-256-GCM (`OUTBOX_ENCRYPTION_KEY`, AAD-bound to account type/identifier/purpose) before inserting into `public.email_outbox`, registering `drainEmailOutbox` with `@vercel/functions` `waitUntil` prior to returning HTTP `200`.
     - Encrypted payloads and recipient details are cleared immediately upon successful send, permanent failure, or verification/expiry invalidation, and an independent daily `pg_cron` retention job (`service_cleanup_email_outbox(7)`) prunes old outbox & challenge records.
     - The bounded-concurrency worker (`GET /api/internal/process-outbox`, protected by `CRON_SECRET`) claims small batches within strict execution budgets, preserves delivery attempts across unattempted releases, temporary preflight challenge-lookup errors (rescheduled with exponential backoff without failing valid challenges), and crash recoveries, and permanently rejects any challenge where `verified_at` is set, `consumed_at` is set, expiry metadata is missing/malformed, or `expires_at <= now()`.
     - `POST /api/auth/verify-otp` delegates verification to the row-locked (`FOR UPDATE`) PostgreSQL RPC `service_verify_otp_challenge`, capping failed attempts atomically at 5 and guaranteeing at most one completion token per challenge while returning a single uniform failure message.
   - Successful password resets (`service_reset_verified_password` and `admin_reset_password`) revoke active sessions (`delete from auth.sessions`).

3. **Trusted IP Extraction & Anti-Spam Rate Limiting**
   - `clientIp()` in `api/_lib/auth-server.ts` validates IPs with `node:net`'s `isIP()` and prioritizes platform-trusted headers (`x-vercel-forwarded-for`, `x-real-ip`, and `cf-connecting-ip` only with `cf-ray`), ignoring caller-spoofable leftmost `x-forwarded-for` values.
   - **Fail-Closed Rate Limiting**: All rate-limit RPC calls (`service_check_rate_limit` and `check_rate_limit` across `/api/auth/*`, `/api/support/report`, and `/api/chat`) fail closed, returning HTTP `429` on `false` and HTTP `503` on RPC errors, missing data, or unexpected payloads.
   - `POST /api/auth/recovery-request` enforces both per-IP (`5/hr`) and per-identifier (`3/hr`) rate limits.
   - `POST /api/support/report` includes a bot honeypot field, 1-hour duplicate suppression, strict anonymous rate caps (`3/hr` per IP and `30/hr` global anonymous cap), and a `10/hr` authenticated user cap.

4. **Profile Claiming & Operator Assignment Protection**
   - `claim_faculty_profile(p_faculty_id)` enforces that an official can claim **only** the directory profile mapped to their verified Employee ID (`employee_registry.faculty_id` or matching `public_email`).
   - `operator_add_official` is locked against non-admin callers; operator-to-official assignments are strictly administrator-controlled.

5. **Row-Level Security (RLS) & Canonical Writes**
   - RLS is enabled on all application tables, including `student_registry`, `employee_registry`, `identity_verification_challenges`, `account_recovery_requests`, and `problem_reports`.
   - Direct table writes to `faculty_current_status` are denied; all updates pass through `publish_faculty_status`, `clear_faculty_status`, `set_faculty_status_note`, and `presence_tick`.
   - Students and unauthorized staff cannot read placement programs, rosters, contact details, or session attendance.

6. **Ask Campus AI Security**
   - `/api/chat` authenticates every request with the caller's Supabase JWT and executes all lookups under that user's RLS context (never `service_role`).
   - Read-only tools only; `absentStudents` strips phone/email/proctor contact columns; untrusted database text is sanitized before reaching Google Gemini; rate-limited to 20 requests/minute/user.

7. **Spreadsheet & Export Safety**
   - Client and server validate roster & registry imports (types, lengths, email/phone regexes, duplicate detection, 5,000-row cap).
   - CSV and Excel exports neutralize formula injection (`=`, `+`, `-`, `@`, tab, CR) via `safeCell()`.

## Residual Risks & Production Safeguards

- **Email provider & domain DNS**: Production deployments must configure SPF, DKIM, and DMARC on the sending domain (`EMAIL_FROM`) so OTP emails are not delayed or spoofed.
- **SMTP duplicate-delivery limitation**: The Resend transport sends a deterministic `Idempotency-Key` (`otp-<challenge_id>`) to prevent duplicate provider dispatches. Standard SMTP has no protocol-level idempotency guarantee (the `X-Idempotency-Key` header is advisory only); if an SMTP server accepts a message (`250 OK`) and the worker crashes or disconnects before recording `status = 'sent'` in Postgres, stale-lock recovery may deliver a duplicate OTP email. Use Resend in production when strict at-most-once email suppression is desired.
- **OTP_HMAC_SECRET generation**: Generate a 32+ character secret via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- **Database migrations**: Apply all migrations through `20261208000600_outbox_preflight_backoff.sql` to Supabase before deploying the updated frontend and API functions.

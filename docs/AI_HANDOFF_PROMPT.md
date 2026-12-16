# Campus Presence — Engineering Handoff & Architecture Brief

This document describes the current verified state of the **Campus Presence** codebase (`8 December 2026`). Every module, security boundary, environment variable, and workflow documented here reflects the actual source files in the repository.

---

## 0. Project Identity & Rules

- **Name:** Campus Presence — Real-Time Campus Presence Intelligence System
- **Scope:** Academic final-year B.Tech (Information Technology) project for Aditya University, Surampalem, Andhra Pradesh, India. It is an academic project, not an official university system.
- **Current Repository Maintainer Attribution:** Footer across all pages must read `Developed and maintained by Veera Pradeepthi Kamichetty`, without personal GitHub links or invented team names. Preserve open-source notices and accurate contributor history.
- **Node.js Runtime:** Node `>=24` (aligned across `package.json`, `.github/workflows/ci.yml`, and locked dependencies).
- **Hygiene:** Never commit `.env`, `.env.local`, `.demo-credentials.local.json`, `node_modules/`, build outputs, API keys, or real student/staff personal data. Never force-push or rewrite Git history.

---

## 1. Core Capabilities

1. **Live Faculty Presence ("Cabin Directory")**
   - 455 real university faculty/leadership profiles + 5 clearly marked fictional demo profiles.
   - Canonical single-row status per faculty member (`faculty_current_status`), versioned and synced over Supabase Realtime (`faculty-status` channel).
   - Statuses: `Available`, `Unavailable`, `In a meeting`, `At lunch`, `On leave`, `Unconfirmed`.
   - Automatic 5:00 PM IST reset (Mon–Sat) + 1-minute `presence_tick()` via `pg_cron`. Client displays freshness timestamps, valid-until times, and an `Aging` badge after 3 hours.

2. **Institutional OTP Verification, Recovery & Role Security**
   - **Registration (`/register`)**: Three public categories (`Student`, `Operator`, `Official`). Admin accounts can never be self-registered.
   - **Registry Authority**: Students are validated against `student_registry`; Officials and Operators are validated against `employee_registry` (`eligible_role` + `is_active`). Authoritative names and academic metadata (department, year, section) come strictly from the registry and cannot be altered by users during registration or from `/profile`. Only administrators can correct identity/academic fields via `admin_update_profile_identity` (audited).
   - **OTP Anti-Enumeration, Concurrency & Encrypted Outbox**: `POST /api/auth/request-otp` creates real decoy challenges for unmatched IDs, encrypts valid OTP payloads with AES-256-GCM (`OUTBOX_ENCRYPTION_KEY`, AAD-bound) into `public.email_outbox` without storing plaintext OTPs or emails, and registers bounded background delivery with `@vercel/functions` `waitUntil` so latency and provider errors never leak account existence. `GET /api/internal/process-outbox` (`vercel.json` Cron `*/5 * * * *`, requiring Vercel Pro/sub-daily cron support or Hobby `"0 0 * * *"` / external scheduler) retries failed sends with bounded concurrency, rejects verified/consumed/expired challenges (`verified_at IS NULL`), preserves attempts on unattempted time-budget releases, scrubs payloads on completion/failure, and pairs with independent `pg_cron` retention cleanup (`service_cleanup_email_outbox`). `POST /api/auth/verify-otp` executes the row-locked (`FOR UPDATE`) PostgreSQL RPC `service_verify_otp_challenge`, capping attempts atomically at 5.
   - **Fail-Closed Rate Limiting**: All endpoints (`request-otp`, `verify-otp`, `complete`, `recovery-request`, `support/report`, `chat`) treat rate-limit RPC failures or unexpected results as HTTP `503` and block the protected operation.
   - **OTP Cryptography**: 6-digit OTPs (`crypto.randomInt`) and single-use completion tokens are hashed with HMAC-SHA256 using `OTP_HMAC_SECRET` (`>= 32` characters), 10-minute TTL, 60-second resend cooldown, max 5 attempts.
   - **Password Recovery (`/forgot-password`) & Existing Account Handling**: Verified institutional email OTP supports both forgotten password resets and recovery if an already-registered user attempts registration. Password resets revoke active `auth.sessions`.
   - **Admin-Assisted Recovery**: Users without valid email mappings can submit a request via `/api/auth/recovery-request` (rate-limited by trusted IP + identifier) for review in **Admin → Recovery & reports**.
   - **Strict Profile Claiming & Operator Assignments**:
     - `claim_faculty_profile` permits an Official to claim **only** the faculty profile mapped to their verified `employee_registry.faculty_id` (or matching `public_email`).
     - `operator_add_official` is locked to administrators only; operators cannot self-assign arbitrary officials.

3. **Official Calendar & Presence Menu**
   - Teams-style avatar menu (`StatusPopover`, `DurationDialog`, `StatusMessageDialog`).
   - `/calendar` supports Day, Work week, Week, and Month views with horizontal scroll safety on mobile, private/public visibility, and `pg_cron` automated status transitions.

4. **Placement Programs & Attendance**
   - Private per-owner/program-staff management (`can_access_program`).
   - Excel (`.xlsx`) / CSV roster import with column detection, validation, duplicate detection, error CSV export, and 5,000-row cap.
   - Session roster snapshots, individual & bulk attendance with overwrite confirmation, live co-coordinator Realtime updates, `attendance_change_history` audit trail UI, Recharts analytics, safe `delete_placement_program`, and formula-injection-protected exports.

5. **Ask Campus AI (Direct Google Gemini)**
   - `POST /api/chat` authenticates the user's Supabase JWT and runs every database query under that user's RLS context (never `service_role`).
   - Fast deterministic lookups (`api/_lib/intent.ts`) plus direct Google Gen AI SDK (`@google/genai`) function calling (`gemini-2.5-flash` configurable via `GEMINI_MODEL`).
   - Read-only tools; `absentStudents` omits student/proctor contact columns; untrusted DB fields are sanitized via `sanitizeForModel`; `X-Ask-Mode` accurately reports `lookup`, `generative`, or `fallback`.

6. **Admin Console & Support**
   - 6 tabs in `/admin`: `Users & roles` (including institutional identity correction & session-revoking password resets), `Student registry` (CRUD + CSV/Excel import + templates), `Employee registry` (CRUD + CSV/Excel import + templates + pre-assigned operators), `Faculty data` (includes inactive profiles), `Recovery & reports`, and `Audit log` (filter + JSON detail modal).
   - Public `/privacy`, `/terms`, and `/help#report` (with honeypot, strict anonymous IP + global rate limits, and duplicate suppression).

---

## 2. Design System (`src/styles/index.css`)

- **Fonts (self-hosted):** `Cormorant Garamond Variable` (display & serif italic accents) and `Jost Variable` (UI text).
- **Palette:** Hunter Green (`#1F4D3A`, `#163A2C`, `#14261E`), Antique Brass (`#A9823A`, `#F3EAD3`), Oxblood (`#7A2E2E`), Ivory/Parchment (`#FFFDF8`, `#F7F3EA`, `#EFE8DA`, `#E2D9C6`).
- **UI Effects:** Liquid-glass classes (`.glass`, `.glass-navy`, `.glass-card`, `.glass-panel`) with pointer specular highlight (`liquidPointer.ts`), Motion 15 animations (`MotionConfig reducedMotion="user"`), and Lenis smooth scrolling.

---

## 3. Repository Map

- `api/auth/` — `request-otp.ts`, `verify-otp.ts`, `complete.ts`, `recovery-request.ts`
- `api/support/` — `report.ts`
- `api/_lib/` — `auth-server.ts` (HMAC crypto, `@vercel/functions` `waitUntil`, fail-closed rate limiters, trusted IP extraction), `mailer.ts` (Resend / SMTP with idempotency & timeouts), `outbox.ts` (persistent email outbox drain), `intent.ts`
- `api/internal/` — `process-outbox.ts` (`CRON_SECRET`-authenticated `GET`/`POST` worker scheduled via `vercel.json` Cron `*/5 * * * *`)
- `api/chat.ts` — Ask Campus endpoint (`@google/genai` + deterministic lookups)
- `src/pages/` — `public/` (`Landing`, `Auth`, `Help`, `Legal`), `Dashboard`, `Directory`, `Availability`, `Calendar`, `ClaimProfile`, `Personal`, `StatusPages`, `placement/` (`Placement`, `Attendance`), `admin/Admin`
- `src/lib/` — `supabase.ts`, `status.ts`, `time.ts`, `calendar.ts`, `roster.ts`, `registryImport.ts`, `utils.ts`, `liquidPointer.ts`, `smoothScroll.ts`, `useScrolled.ts`
- `supabase/migrations/` — `20261206000100` through `20261208000600` (apply in filename order)
- `tests/` — `unit/` (`roster`, `registry`, `auth-server`, `security-regression`, `logic`), `e2e/` (`public`, `app-flows`)

---

## 4. Environment Variables & Deployment Checklist

1. **Supabase**: Apply all migrations in `supabase/migrations/` in ascending order through `20261208000600_outbox_preflight_backoff.sql`.
2. **Vercel / Server Secrets** (never prefix with `VITE_`):
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `OTP_HMAC_SECRET` (32+ chars; generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `OUTBOX_ENCRYPTION_KEY` (32+ chars / 64 hex; encrypts `email_outbox` payloads with AES-256-GCM)
   - `CRON_SECRET` (32+ chars; authorizes `GET / POST /api/internal/process-outbox` scheduled in `vercel.json`)
   - `GEMINI_API_KEY` and `GEMINI_MODEL` (`gemini-2.5-flash`)
   - `EMAIL_FROM` and either `RESEND_API_KEY` or `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS`
3. **Browser Public Variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
4. **Post-Deploy**: Seed an initial admin in `user_roles`, import real Student & Employee registries via `/admin`, and run `npm run test:db` against staging/verification environments with fictional demo credentials only.

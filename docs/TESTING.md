# Testing Guide & Verification Results (2026-12-08)

## Local Automated Verification Summary (Node.js `v24.23.0`)

| Check | Command | Scope & Conditions | Status |
|---|---|---|---|
| ESLint | `npm run lint` | All TypeScript, TSX, and MJS source files (`Node v24.23.0`) | **PASS** (0 errors, 0 warnings) |
| TypeScript | `npm run typecheck` | `tsc -b --noEmit` across `src/`, `api/`, `tests/` (`Node v24.23.0`) | **PASS** |
| Production build | `npm run build` | `tsc -b && vite build` (`Node v24.23.0`) | **PASS** |
| Unit & regression tests (Vitest) | `npm test` | 5 files, 44 tests (`roster`, `registry`, `auth-server`, `security-regression`, `logic`); `security-regression.test.ts` uses in-memory mocks (`Node v24.23.0`) | **PASS** (44 / 44 passed) |
| E2E tests (Playwright) | `npx playwright test --reporter=list` | 2 files (`public.spec.ts`, `app-flows.spec.ts`) across Desktop Chrome & Pixel 7 Mobile; API and Supabase routes use Playwright mocks (`Node v24.23.0`) | **PASS** (20 / 20 passed) |
| Live DB & RLS suite | `npm run test:db` | Requires live Supabase credentials (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) and `.demo-credentials.local.json` | **BLOCKED** (no live Supabase `.env.local` in workspace) |
| Live Email & Gemini API | Manual / HTTP probe | Requires `RESEND_API_KEY` or `SMTP_*`, `OUTBOX_ENCRYPTION_KEY`, and `GEMINI_API_KEY` | **BLOCKED** (no live provider credentials in workspace) |

## What Each Test Suite Covers

- **`tests/unit/roster.test.ts` (6 tests)**: Spreadsheet header detection (including proctor vs student phone disambiguation), leading-zero preservation, duplicate/invalid row detection, CSV escaping, and spreadsheet formula injection protection (`safeCell`).
- **`tests/unit/registry.test.ts` (3 tests)**: Student Registry and Employee Registry column auto-detection, email validation, duplicate roll/email detection, and role validation (`official` / `operator` only; rejects `admin`).
- **`tests/unit/auth-server.test.ts` (8 tests)**: Identifier normalization, password complexity bounds, institutional email masking, 6-digit OTP HMAC generation & constant-time verification, `OTP_HMAC_SECRET` 32-character minimum check, AES-256-GCM outbox encryption (`getOutboxEncryptionKey`, `encryptOutboxPayload`, `decryptOutboxPayload` AAD & tampering rejection), trusted IP extraction (`x-vercel-forwarded-for`, `x-real-ip`, `cf-connecting-ip` + `cf-ray`, ignoring spoofed `x-forwarded-for`), and unauthenticated `/api/chat` rejection.
- **`tests/unit/security-regression.test.ts` (17 tests, mocked Supabase/mailer)**:
  - Concurrent wrong-OTP flood (10 simultaneous requests capped strictly at 5 attempts, locking challenge) and concurrent valid-OTP race (5 simultaneous requests allow at most 1 completion session).
  - AES-256-GCM outbox encryption at rest (zero plaintext OTP or recipient stored across `identity_verification_challenges`, `email_outbox`, and `audit_logs`), `@vercel/functions` `waitUntil` registration before returning HTTP `200`, fail-closed `503` when `OUTBOX_ENCRYPTION_KEY` is missing/short, wrong-key decryption error handling, payload scrubbing on completion/failure, `TimeoutError` (`DOMException`) preservation, claim DB error handling, and indistinguishable responses under slow/failing email delivery.
  - Fail-closed pre-dispatch challenge validation in `drainEmailOutbox()`: never decrypts or sends an OTP when Supabase lookup returns an error, challenge row is missing, `expires_at` is malformed/invalid, `verified_at` is set, `consumed_at` is set, or challenge has expired; preflight DB lookup errors preserve `attempts === 0` (`preflight_failures` exponential backoff prevents immediate retry loops and never marks valid challenges failed), recover normally once lookup succeeds, and permanently ineligible challenges scrub payloads cleanly.
  - `GET / POST /api/internal/process-outbox` authentication (`CRON_SECRET` missing/short `503`, missing/wrong Bearer `401`, valid `200`), large queue batch sizing (`6` out of `18`) with bounded concurrency (`3`) under slow provider latency, releasing unattempted jobs without burning `attempts` when execution budget expires, stale lock recovery (`stale_recoveries`) without false retry exhaustion, strict rejection of already-verified (`verified_at IS NOT NULL`), consumed, and expired challenges (both SQL claim and pre-send JS check), and independent retention cleanup (`service_cleanup_email_outbox(7)`).
  - Fail-closed rate-limit verification (HTTP `503` on RPC `error`, `null_data`, `unexpected`, and `throw`) across `request-otp`, `verify-otp`, `complete`, `recovery-request`, `support/report`, and `chat`.
  - Expired OTP rejection, completion token replay rejection, ignoring manipulated registration profile fields, honeypot drop, duplicate report rejection, and per-IP throttling.
- **`tests/unit/logic.test.ts` (10 tests)**: Status expiration (`effectiveStatus`), aging confirmation detection (`isStaleStatus`, `freshness`), 5:00 PM IST daily reset including Sunday skip, search ranking & Levenshtein typo tolerance, password strength scoring, Ask Campus intent detection, and prompt-injection sanitization.
- **`tests/e2e/public.spec.ts` & `tests/e2e/app-flows.spec.ts` (20 tests across Desktop & Mobile)**:
  - Landing page, Login, OTP Register (`authoritative-registry-card`), Forgot Password, Help Center, Privacy Policy, Terms of Use, protected route redirects, Student/Operator/Official/Admin flows, and mobile overflow checks.

## Live Integration Verification Required Before Production Launch

Once live credentials are configured in `.env.local` / Vercel and migrations through `20261208000600_outbox_preflight_backoff.sql` are applied:
1. Run `npm run test:db` against the target Supabase project to verify live Postgres RLS, row-locked `service_verify_otp_challenge` concurrency limits, `email_outbox` access denial, `pg_cron` retention (`service_cleanup_email_outbox`), `profiles` column restrictions, and anti-escalation triggers.
2. Verify live OTP email delivery via Resend or SMTP on `/register`, `/forgot-password`, and `GET /api/internal/process-outbox`.
3. Verify live Google Gemini responses on `/ask-campus` (`X-Ask-Mode: generative`).

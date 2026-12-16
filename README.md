# Campus Presence — Real-Time Campus Presence Intelligence System

A unified real-time faculty availability, placement-attendance, and campus-intelligence platform built as a final-year B.Tech Information Technology project for Aditya University. Students see who is in their cabin right now; officials set their status once and everyone sees the same canonical state instantly; placement coordinators run Excel/CSV-driven rosters and session attendance with audit trails and analytics; and **Ask Campus** answers questions from live, RLS-scoped data via deterministic lookups and Google Gemini.

> Academic project. Not an official Aditya University system. Faculty data comes from the university's public websites; all student data and test fixtures in the repository are fictional.

## Screenshots

Captured from the application UI (`docs/screenshots/`):

| | |
|---|---|
| ![Landing page](docs/screenshots/01-landing.png) | ![Sign in with three categories](docs/screenshots/02-login.png) |
| **Landing** | **Sign in — Student / Operator / Official** |
| ![Student dashboard](docs/screenshots/03-student-dashboard.png) | ![Cabin directory](docs/screenshots/04-directory.png) |
| **Student dashboard** | **Cabin directory** |
| ![Ask Campus](docs/screenshots/05-ask-campus.png) | ![Official dashboard](docs/screenshots/06-official-dashboard.png) |
| **Ask Campus — live lookup** | **Official — set availability** |
| ![Placement programs](docs/screenshots/07-programs.png) | ![Program analytics](docs/screenshots/08-analytics.png) |
| **Placement programs** | **Attendance analytics** |
| ![Session attendance](docs/screenshots/09-attendance.png) | ![Mobile dashboard](docs/screenshots/10-mobile-dashboard.png) |
| **Session attendance (bulk & individual)** | **Mobile** |
| ![Official calendar](docs/screenshots/11-calendar.png) | ![Presence menu](docs/screenshots/12-presence-menu.png) |
| **Official calendar** | **Teams-style presence menu** |

## Features

- **Institutional Identity Verification & OTP Onboarding** — Students verify using their university roll number against `student_registry`, and staff (Official / Operator) verify using their Employee ID against `employee_registry`. A 6-digit HMAC-hashed OTP (10-minute expiry, 60-second resend cooldown, max 5 attempts) is sent to the registered institutional email. Admin accounts can never be self-registered.
- **Self-Service Forgot Password & Existing-Account Recovery** — Forgot Password (`/forgot-password`) and duplicate-registration handling both verify ownership via the registered institutional email OTP, allow secure password replacement, and revoke active sessions. Users without a valid email mapping can submit an Administrator-Assisted Recovery Request.
- **Strict Role & Profile Binding** — Officials can claim only the Cabin Directory profile mapped to their verified Employee ID (no claiming another faculty member's profile). Operators must be approved in `employee_registry` and assigned to faculty members exclusively by an administrator.
- **Canonical Live Faculty Presence** — Available · Unavailable · In a meeting · On leave · At lunch · Unconfirmed. One database row per faculty member, versioned, broadcast over Supabase Realtime, with Teams-style avatar menu, duration presets, status notes, aging indicators (>3h), and 5:00 PM IST Mon–Sat automatic reset (`pg_cron`).
- **Official Calendar** — Day, work-week, week, and month views with private/public events and automatic status transitions via a 1-minute `pg_cron` tick.
- **Placement Programs & Attendance** — Private per-owner/staff programs, Excel/CSV roster import with column mapping, duplicate detection, error CSV export, roster snapshots per session, individual & bulk attendance with overwrite confirmation, live co-coordinator sync, attendance change audit trail, charts, and formula-injection-safe CSV/Excel exports.
- **Ask Campus AI (Google Gemini)** — Deterministic database lookups plus direct `@google/genai` function calling (`gemini-2.5-flash` configurable via `GEMINI_MODEL`), running strictly under the caller's Supabase JWT and RLS permissions.
- **Admin Console** — Users & roles, Student Registry (with CSV/Excel import + templates), Employee Registry (with CSV/Excel import + templates + pre-assigned operators), Faculty Data (including inactive profiles), Recovery Requests & Problem Reports, and full Audit Log viewer.
- **Legal, Support & Account Control** — Privacy Policy (`/privacy`), Terms of Use (`/terms`), updated Help Center with Report a Problem (`/help#report`), notification & reduced-motion preferences, and self-service permanent account deletion.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["React 19 + Vite SPA (Vercel)"]
    UI[Pages & components] --> RQ[React Query cache]
    RT[Single realtime channel] --> RQ
  end
  subgraph Vercel["Vercel Functions (Server-only secrets)"]
    AUTH["/api/auth/*<br/>OTP Verification & Recovery"]
    CHAT["/api/chat<br/>Ask Campus"]
    SUPPORT["/api/support/report<br/>Problem Reports"]
  end
  subgraph Supabase
    SAUTH[Supabase Auth]
    DB[(Postgres + RLS)]
    RPC[Security-definer RPCs]
    CRON[pg_cron<br/>5 PM IST reset & 1-min tick]
    REAL[Realtime]
  end
  UI -- publishable key + user JWT --> RPC
  UI --> SAUTH
  UI -- OTP & recovery flows --> AUTH
  AUTH -- service_role + HMAC OTP --> DB
  AUTH -- Resend / SMTP --> MAIL[Institutional Email]
  RPC --> DB
  CRON --> DB
  DB --> REAL --> RT
  UI -- Bearer JWT --> CHAT
  CHAT -- user JWT, RLS applies --> DB
  CHAT --> GEMINI[Google Gemini API]
```

### Data model & documentation

Detailed documentation lives in `docs/`:
- [Architecture, API, Database & Deployment Guide](docs/ARCHITECTURE_AND_FEATURES.md)
- [Security Model & Audit](docs/SECURITY.md)
- [Faculty Data Sources & Discrepancies](docs/FACULTY_DATA.md)
- [Testing Guide & Verification Results](docs/TESTING.md)

## Tech stack

React 19 · TypeScript · Vite 8 · Tailwind CSS 4 · Radix UI · Motion · TanStack Query · React Hook Form + Zod · Recharts · ExcelJS · PapaParse · Supabase (Postgres, Auth, Realtime, pg_cron) · Vercel Functions · Google Gen AI SDK (`@google/genai`) · Nodemailer · Vitest · Playwright.

## Running locally

Requires **Node.js 24+** (matching `.github/workflows/ci.yml` and locked dependencies).

```bash
npm install
cp .env.example .env.local
# Generate OTP_HMAC_SECRET:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Fill VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY,
# OTP_HMAC_SECRET (32+ chars), GEMINI_API_KEY, and RESEND_API_KEY (or SMTP_* credentials)
npm run dev
```

Apply all files in `supabase/migrations/` in filename order (through `20261208000600_outbox_preflight_backoff.sql`), then `supabase/seed/demo_seed.sql` for demo faculty and fictional demo registry entries.

### Environment Variables

| Variable | Scope | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | Browser + Server | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser + Server | Supabase publishable (anon) key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only** | Used by `/api/auth/*`, `/api/support/report`, and `/api/internal/process-outbox` (never prefix with `VITE_`) |
| `OTP_HMAC_SECRET` | **Server only** | Minimum 32-char random secret for HMAC-SHA256 OTP & completion token hashing |
| `OUTBOX_ENCRYPTION_KEY` | **Server only** | Minimum 32-char random key (64 hex chars recommended) for AES-256-GCM encryption of `email_outbox` payloads |
| `CRON_SECRET` | **Server only** | Minimum 32-char random secret protecting `GET / POST /api/internal/process-outbox`. The `"*/5 * * * *"` schedule in `vercel.json` requires a Vercel plan that supports sub-daily cron jobs (Pro/Enterprise); on Vercel Hobby, change `"schedule"` to `"0 0 * * *"` or invoke `GET /api/internal/process-outbox` from an external scheduler with `Authorization: Bearer <CRON_SECRET>` |
| `GEMINI_API_KEY` | **Server only** | Google Gemini API key for `/api/chat` |
| `GEMINI_MODEL` | **Server only** | Gemini model ID (default: `gemini-2.5-flash`) |
| `EMAIL_FROM` | **Server only** | Sender header for verification OTP emails |
| `RESEND_API_KEY` | **Server only** | Resend API key (or configure `SMTP_*` below) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | **Server only** | Optional SMTP transport when `RESEND_API_KEY` is unset |
| `CP_ADMIN_IDENTIFIER`, `CP_ADMIN_PASSWORD` | Local scripts only | Used by `npm run import:faculty` (never deploy) |

## Testing

| Command | What it checks |
|---|---|
| `npm run lint` | ESLint static analysis |
| `npm run typecheck` | Strict TypeScript type checking |
| `npm test` | Vitest unit & server-helper tests |
| `npm run build` | Production Vite bundle |
| `npm run test:e2e` | Playwright browser tests (public + mocked authenticated journeys) |
| `npm run test:db` | Live Supabase RLS, realtime, and authorization suite (requires `.demo-credentials.local.json` and live Supabase) |

---

Developed and maintained by Veera Pradeepthi Kamichetty

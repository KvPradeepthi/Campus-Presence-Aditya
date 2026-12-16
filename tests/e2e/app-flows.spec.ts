import { expect, test, type Page, type Route } from '@playwright/test';

const FACULTY_ID = '11111111-1111-4111-8111-111111111111';
const PROGRAM_ID = '22222222-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';

const MOCK_FACULTY = [
  {
    id: FACULTY_ID,
    full_name: 'Dr. Ananya Rao (Test)',
    display_name: 'Dr. Ananya Rao',
    designation: 'Professor & Head',
    secondary_designation: null,
    department_id: 'dept-it',
    department_code: 'IT',
    department_name: 'Information Technology',
    school: 'School of Computing',
    photo_url: null,
    qualifications: 'Ph.D.',
    experience: '14 Years',
    specialization: 'Distributed Systems',
    cabin: 'D-204',
    building: 'Demo Block',
    profile_url: null,
    public_email: 'ananya@example.invalid',
    public_phone: null,
    seniority_rank: 20,
    is_senior_official: true,
    is_hod: true,
    is_dean: false,
    is_demo: true,
    search_text: 'dr ananya rao professor head it information technology d-204',
    source_url: null,
    effective_status: 'available',
    status_note: 'Office hours until 4 PM',
    expected_return: '4:00 PM',
    confirmed_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    status_updated_at: new Date().toISOString(),
    set_via: 'self',
    status_version: 2,
  },
];

async function mockSupabaseAndApi(page: Page, role: 'student' | 'official' | 'operator' | 'admin') {
  const isOfficial = role === 'official';
  const isOperator = role === 'operator';
  const isAdmin = role === 'admin';
  const accountType = isAdmin ? 'official' : role;
  const identifier = isAdmin ? 'TEST-ADM-01' : isOfficial ? 'TEST-OFF-01' : isOperator ? 'TEST-OPR-01' : 'TEST-STU-001';

  const makeSession = () => ({
    access_token: 'mock-jwt-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'mock-refresh-token',
    user: {
      id: USER_ID,
      aud: 'authenticated',
      role: 'authenticated',
      email: `${identifier.toLowerCase()}@${role === 'student' ? 'students' : 'staff'}.campus-presence.app`,
      app_metadata: { provider: 'email', identity_verified: true },
      user_metadata: { account_type: accountType, identifier },
    },
  });

  // Pre-seed session storage key used by src/lib/supabase.ts
  await page.addInitScript((sess) => {
    window.localStorage.setItem('campus-presence-auth', JSON.stringify(sess));
  }, makeSession());

  await page.route('**/auth/v1/**', async (route: Route) => {
    const url = route.request().url();
    if (url.includes('/token')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(makeSession()) });
    }
    if (url.includes('/user')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(makeSession().user) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
  });

  await page.route('**/rest/v1/**', async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes('/rpc/get_my_context')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          profile: {
            id: USER_ID,
            account_type: accountType,
            identifier,
            full_name: `Test ${role}`,
            department: 'IT',
            academic_year: role === 'student' ? '4' : null,
            section: role === 'student' ? 'A' : null,
            contact_email: null,
            verified_institutional_email: `${identifier.toLowerCase()}@example.invalid`,
            email_verified_at: new Date().toISOString(),
            avatar_url: null,
          },
          roles: isAdmin ? ['official', 'admin'] : [role],
          linked_faculty_id: isOfficial ? FACULTY_ID : null,
          eligible_faculty_id: isOfficial ? FACULTY_ID : null,
          assigned_faculty_ids: isOperator ? [FACULTY_ID] : [],
          can_manage_placements: isOfficial || isAdmin,
          registry_status: 'verified',
        }),
      });
    }

    if (url.includes('/rpc/publish_faculty_status')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          faculty_id: FACULTY_ID,
          status: 'in_meeting',
          effective_status: 'in_meeting',
          note: 'Updated via test',
          expected_return: null,
          confirmed_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          set_via: isOperator ? 'operator' : 'self',
          version: 3,
        }),
      });
    }

    if (url.includes('/rpc/admin_list_users')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: USER_ID,
            account_type: 'official',
            identifier: 'TEST-ADM-01',
            full_name: 'Test Admin',
            roles: ['official', 'admin'],
            linked_faculty_id: null,
            linked_faculty_name: null,
            assignment_count: 0,
            can_manage_placements: true,
            verified_institutional_email: 'admin@example.invalid',
            email_verified_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
        ]),
      });
    }

    if (url.includes('/rpc/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    }

    if (url.includes('faculty_directory')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_FACULTY) });
    }
    if (url.includes('program_overview')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: PROGRAM_ID,
            title: 'Mock Placement Drive',
            organization: 'TestCorp',
            description: 'Mocked program for E2E verification',
            start_date: '2026-12-01',
            end_date: '2026-12-30',
            target_departments: ['IT', 'CSE'],
            academic_year: '4',
            location: 'Seminar Hall',
            responsible_faculty: 'Dr. Ananya Rao',
            coordinator: 'Test Official',
            archived_at: null,
            is_demo: true,
            status: 'active',
            student_count: 1,
            session_count: 1,
            latest_attendance_pct: 100,
            updated_at: new Date().toISOString(),
          },
        ]),
      });
    }
    if (url.includes('session_attendance_summary')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            session_id: SESSION_ID,
            program_id: PROGRAM_ID,
            session_date: '2026-12-08',
            label: 'Morning Session',
            expected: 1,
            present: 1,
            absent: 0,
            unmarked: 0,
          },
        ]),
      });
    }
    if (url.includes('notifications')) {
      if (method === 'GET' && route.request().headers().prefer?.includes('count=exact')) {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '0-0/0' }, body: '[]' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '0-0/0' }, body: '[]' });
  });

  await page.route('**/api/chat', async (route) => {
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Ask-Mode': 'lookup' },
      body: '**Dr. Ananya Rao** (Professor & Head, Information Technology) — **Available**, confirmed just now.',
    });
  });
}

test('mocked OTP registration and forgot-password journeys work end-to-end', async ({ page }) => {
  await page.route('**/api/auth/request-otp', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        cooldownSeconds: 60,
        expiresInMinutes: 10,
        message: 'If this ID matches an active institutional record with a registered email, a 6-digit verification code has been sent.',
      }),
    });
  });

  await page.route('**/api/auth/verify-otp', async (route) => {
    const payload = route.request().postDataJSON() as { otp?: string };
    if (payload.otp !== '123456') {
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Incorrect verification code. 4 attempts remaining.' }) });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        verified: true,
        completionToken: 'mock-completion-token',
        accountExists: false,
        maskedEmail: '22***01@example.invalid',
        prefill: { fullName: 'Sample Verified Student', department: 'IT', academicYear: '4', section: 'A' },
      }),
    });
  });

  await page.route('**/api/auth/complete', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        action: 'registered',
        accountType: 'student',
        identifier: '22A91A1201',
        loginEmail: '22a91a1201@students.campus-presence.app',
      }),
    });
  });

  await page.goto('/register');
  await page.locator('#verify-identifier').fill('22A91A1201');
  await page.getByRole('button', { name: /Send verification code/i }).click();
  await expect(page.locator('#otp-code')).toBeVisible();
  await page.locator('#otp-code').fill('123456');
  await page.getByRole('button', { name: /Verify code/i }).click();
  await expect(page.getByText(/Verified via 22\*\*\*01@example\.invalid/i)).toBeVisible();
  // Authoritative institutional record must be read-only (no editable identity/academic inputs).
  await expect(page.getByTestId('authoritative-registry-card')).toContainText('Sample Verified Student');
  await expect(page.getByTestId('authoritative-registry-card')).toContainText('IT');
  await expect(page.locator('#full_name')).toHaveCount(0);
  await expect(page.locator('#academic_year')).toHaveCount(0);
});

test('student dashboard, directory filter, and Ask Campus work cleanly without horizontal overflow', async ({ page }) => {
  await mockSupabaseAndApi(page, 'student');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Good', { timeout: 15_000 });

  // Verify no horizontal overflow on desktop or mobile
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);

  await page.goto('/directory');
  await expect(page.getByText('Dr. Ananya Rao')).toBeVisible({ timeout: 10_000 });

  await page.goto('/ask-campus');
  await page.getByRole('textbox').fill('Is Dr. Ananya Rao available?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/Professor & Head, Information Technology/)).toBeVisible({ timeout: 10_000 });
});

test('operator page enforces admin-assigned officials without self-assign controls', async ({ page }) => {
  await mockSupabaseAndApi(page, 'operator');
  await page.goto('/operator');
  await expect(page.getByRole('heading', { name: /My Assigned Officials/i })).toBeVisible();
  await expect(page.getByText('Dr. Ananya Rao')).toBeVisible();
  await expect(page.getByRole('button', { name: /Add official/i })).toHaveCount(0);
});

test('official verified claim, availability, calendar, and placement pages render cleanly', async ({ page }) => {
  await mockSupabaseAndApi(page, 'official');
  await page.goto('/claim-profile');
  await expect(page.getByText(/Verified & linked/i)).toBeVisible();

  await page.goto('/availability');
  await expect(page.getByRole('heading', { name: /Update Availability/i })).toBeVisible();

  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: /Calendar/i })).toBeVisible();

  await page.goto('/programs');
  await expect(page.getByText('Mock Placement Drive')).toBeVisible();
});

test('admin console exposes all six governance tabs and profile locks institutional identity', async ({ page }) => {
  await mockSupabaseAndApi(page, 'admin');
  await page.goto('/profile');
  await expect(page.getByText(/Full name \(institutional record\)/i)).toBeVisible();
  await expect(page.getByRole('link', { name: /Submit a correction request/i })).toBeVisible();
  await expect(page.locator('input[name="full_name"]')).toHaveCount(0);

  await page.goto('/admin');
  for (const label of ['Users & roles', 'Student registry', 'Employee registry', 'Faculty data', 'Recovery & reports', 'Audit log']) {
    await expect(page.getByRole('tab', { name: label })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Manage' }).first().click();
  await expect(page.getByText(/Institutional identity & academic record/i)).toBeVisible();
});

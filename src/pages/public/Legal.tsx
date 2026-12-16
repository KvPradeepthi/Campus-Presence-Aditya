import { Link } from 'react-router';
import { Card, PageHeader } from '@/components/ui';

export function PrivacyPolicy() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <PageHeader eyebrow="Legal" title="Privacy Policy" description="How Campus Presence collects, verifies, and protects campus data." />
      <Card className="space-y-5 p-6 text-[14.5px] leading-relaxed text-ink-2">
        <section>
          <h2 className="text-[19px] font-semibold text-ink">1. Academic Project Scope</h2>
          <p className="mt-1">Campus Presence is an academic final-year engineering project developed and maintained by Veera Pradeepthi Kamichetty for Aditya University. It is not an official university enterprise portal.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">2. Institutional Identity &amp; Verification Data</h2>
          <p className="mt-1">Account registration and password recovery use roll numbers or employee IDs matched against an administrator-maintained institutional registry. One-time verification codes are hashed with HMAC-SHA256 and expire automatically after 10 minutes. Plaintext OTP codes and passwords are never stored in the database.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">3. Faculty Directory &amp; Live Availability</h2>
          <p className="mt-1">Faculty profiles originate from public university pages and are visible only to signed-in users. Live availability statuses, optional status notes, and public calendar events are shared across authenticated users and reset automatically at 5:00 PM IST (Monday–Saturday). Private calendar events remain visible only to the event owner.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">4. Placement Rosters &amp; Attendance</h2>
          <p className="mt-1">Placement programs, student rosters, contact details, and attendance records are protected by PostgreSQL Row-Level Security (RLS) and are accessible only to authorised program staff and administrators. Students and unauthorised staff cannot read placement records.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">5. AI Assistant (Ask Campus)</h2>
          <p className="mt-1">Ask Campus executes database queries strictly under the signed-in user&apos;s own permissions. No database credentials, service-role keys, or private student contacts are sent to the Gemini AI model.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">6. Account Deletion &amp; Data Control</h2>
          <p className="mt-1">You can update your profile or permanently delete your account at any time from <Link to="/profile" className="font-semibold text-brand hover:underline">My Profile</Link>. Account deletion removes personal settings, bookmarks, notifications, and private calendar events while keeping anonymised audit records for accountability.</p>
        </section>
      </Card>
    </div>
  );
}

export function TermsOfUse() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <PageHeader eyebrow="Legal" title="Terms of Use" description="Acceptable use guidelines for students, faculty, operators, and administrators." />
      <Card className="space-y-5 p-6 text-[14.5px] leading-relaxed text-ink-2">
        <section>
          <h2 className="text-[19px] font-semibold text-ink">1. Authorised Access Only</h2>
          <p className="mt-1">Users may only register using their own university roll number or employee ID and verify via their registered institutional email address. Impersonation, credential sharing, or attempting to claim another individual&apos;s profile is prohibited and logged.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">2. Responsible Use of Faculty &amp; Student Data</h2>
          <p className="mt-1">Authorised placement staff and operators must handle exported attendance reports and student/proctor contact details responsibly and strictly for academic coordination.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">3. Availability Accuracy</h2>
          <p className="mt-1">Live availability reflects the most recent confirmation by an official, an assigned operator, or a scheduled calendar event. Unconfirmed or aging statuses indicate that live availability has not been recently confirmed.</p>
        </section>
        <section>
          <h2 className="text-[19px] font-semibold text-ink">4. Reporting Issues</h2>
          <p className="mt-1">If you encounter incorrect data, access errors, or security concerns, please submit a report on the <Link to="/help#report" className="font-semibold text-brand hover:underline">Help Center</Link>.</p>
        </section>
      </Card>
    </div>
  );
}

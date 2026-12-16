import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { Accordion } from 'radix-ui';
import { CheckCircle2, ChevronDown, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Field, PageHeader } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';

const FAQ = [
  ['How does registration and institutional verification work?', 'Students enter their university roll number and staff enter their employee ID. Campus Presence validates the ID against the university registry, sends a 6-digit one-time verification code to the registered institutional email address, and only creates or links the account after OTP verification. Admin accounts can never be self-registered.'],
  ['What if I already have an account or forgot my password?', 'Use the Forgot password link on the Sign in page (or verify your institutional email during registration). After entering the 6-digit code sent to your registered email, you can securely set a new password and revoke older sessions. If your institutional email is missing or outdated, submit an administrator-assisted recovery request right from the verification screen.'],
  ['How do students search for faculty?', 'Open the Cabin Directory. Search by full or partial name, initials (e.g. “mvr”), department (IT, CSE, AIML…), designation (Dean, HoD, Registrar) or cabin. Filter by availability, department, senior officials or bookmarks, and sort by name, department, availability or recent updates.'],
  ['What do the status colours and aging badges mean?', 'Green = Available, Red = Unavailable, Amber = In a meeting, Orange = At lunch, Grey = On leave, Light grey = Unconfirmed. Unconfirmed means nobody has confirmed availability today — it is not the same as Unavailable. Confirmations older than 3 hours display an Aging indicator so students know the status may have changed.'],
  ['How do officials link their profile and update availability?', 'After verifying your Employee ID, open Link Profile (or Update Availability) to confirm your verified directory profile — profiles are strictly matched to your Employee ID so nobody else can claim your profile. Then pick Available, Unavailable, In a meeting, On leave or At lunch, set a duration (30 min, 1 h, 2 h, today, this week, or custom) and add an optional status message.'],
  ['How do operators manage assigned officials?', 'Operators (faculty assistants) must be verified employees with administrator-approved operator access. An administrator assigns which officials an operator may assist; operators can then update those officials from My Assigned Officials, while officials can view and remove operators from My Profile.'],
  ['How does the official calendar work?', 'Officials can schedule meetings, classes, campus events, deadlines, and leave in Day, Work week, Week, or Month views. Public events appear on their directory profile; private events remain visible only to the owner. Events can optionally switch live status while in progress and restore the previous status when finished.'],
  ['How does the daily reset work?', 'Every Monday–Saturday at 5:00 PM IST, all statuses return to Unconfirmed automatically via a server-side scheduled database job (pg_cron). Statuses confirmed after 5 PM or on Sunday stay valid for 2 hours. History is never deleted.'],
  ['How do placement faculty upload Excel sheets and mark attendance?', 'Authorised placement officials open Placement Programs → Roster → Import, drag in an .xlsx or .csv file, review automatically detected columns, preview validation and duplicates, and import atomically. Sessions snapshot the active roster; attendance changes are recorded in an audit trail and synced live across co-coordinators.'],
  ['How are reports exported?', 'From a session or the Reports page, download CSV or Excel. Contact details are excluded by default unless explicitly requested by authorised staff; spreadsheet formula injection is neutralised automatically.'],
  ['How does Ask Campus work?', 'Ask Campus answers from the live database using only data your role may see. Simple questions use a fast deterministic lookup; complex questions use Google Gemini with read-only database tools.'],
  ['How do I delete my account?', 'Open My Profile and scroll to Delete account. Deleting your account permanently removes your personal bookmarks, notifications, preferences, and private calendar events, and releases any linked faculty profile while keeping the public directory intact.'],
];

export default function Help() {
  const { pathname } = useLocation();
  const [category, setCategory] = useState<'bug' | 'availability' | 'placement' | 'account' | 'other'>('bug');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const res = await fetch('/api/support/report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ category, subject, description, contactEmail, pagePath: pathname, website }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not submit report.');
      setSubmitted(data.message);
      setSubject('');
      setDescription('');
      setContactEmail('');
      toast.success('Problem report submitted');
    } catch (err) {
      toast.error('Submission failed', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <PageHeader eyebrow="Help Center" title="How Campus Presence works" description="Everything students, officials, operators, and placement faculty need to know." />
      <Accordion.Root type="single" collapsible className="space-y-3">
        {FAQ.map(([q, a]) => (
          <Accordion.Item key={q} value={q} className="card overflow-hidden">
            <Accordion.Header>
              <Accordion.Trigger className="group flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[15px] font-semibold hover:text-brand">
                {q}<ChevronDown className="h-5 w-5 shrink-0 text-muted transition-transform duration-200 group-data-[state=open]:rotate-180" />
              </Accordion.Trigger>
            </Accordion.Header>
            <Accordion.Content className="px-5 pb-4 text-[14px] leading-relaxed text-ink-2">{a}</Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion.Root>

      <section id="report" className="mt-12 scroll-mt-24">
        <Card className="p-6">
          <p className="eyebrow">Support</p>
          <h2 className="mt-1 text-[24px] font-semibold">Report a problem</h2>
          <p className="mt-1 text-[14px] text-muted">Found incorrect faculty data, a UI issue, or need account help? Send a report directly to the Campus Presence administrator.</p>
          {submitted ? (
            <div className="mt-4 space-y-3 rounded-xl bg-sky p-4 text-[14px]">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-st-available" />
                <p>{submitted}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setSubmitted(null)}>Submit another report</Button>
            </div>
          ) : (
            <form onSubmit={submitReport} className="mt-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Category" htmlFor="rep-cat">
                  <select id="rep-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
                    <option value="bug">Technical bug / UI issue</option>
                    <option value="availability">Incorrect faculty / cabin data</option>
                    <option value="account">Account / verification issue</option>
                    <option value="placement">Placement / roster issue</option>
                    <option value="other">Other feedback</option>
                  </select>
                </Field>
                <Field label="Contact email (optional)" htmlFor="rep-email">
                  <input id="rep-email" type="email" className="input" placeholder="you@example.edu" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
                </Field>
              </div>
              <Field label="Subject *" htmlFor="rep-subj">
                <input id="rep-subj" required minLength={3} maxLength={140} className="input" placeholder="Short summary of the issue" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>
              <Field label="Details *" htmlFor="rep-desc">
                <textarea id="rep-desc" required minLength={10} maxLength={2000} rows={4} className="input resize-none" placeholder="Describe what happened and what you expected…" value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={(e) => setWebsite(e.target.value)} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[12px] text-muted">See our <Link to="/privacy" className="underline hover:text-brand">Privacy Policy</Link> and <Link to="/terms" className="underline hover:text-brand">Terms of Use</Link>.</p>
                <Button type="submit" loading={busy}><Send className="h-4 w-4" /> Submit report</Button>
              </div>
            </form>
          )}
        </Card>
      </section>
    </div>
  );
}

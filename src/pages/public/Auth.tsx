import { CampusImage } from '@/components/media/CampusImage';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, GraduationCap, HelpCircle, KeyRound, Mail, ShieldCheck, UserCog } from 'lucide-react';
import { Button, Field, Modal } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { loginEmail, type AccountType } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { useQueryClient } from '@tanstack/react-query';

const CATEGORIES: { id: AccountType; label: string; desc: string; icon: typeof GraduationCap; idLabel: string; placeholder: string }[] = [
  { id: 'student', label: 'Student', desc: 'Find available faculty', icon: GraduationCap, idLabel: 'University Roll Number', placeholder: 'e.g. 22A91A1201' },
  { id: 'operator', label: 'Operator', desc: 'Faculty assistants', icon: UserCog, idLabel: 'Employee ID', placeholder: 'e.g. 4521' },
  { id: 'official', label: 'Official', desc: 'Faculty & officials', icon: ShieldCheck, idLabel: 'Employee ID', placeholder: 'e.g. 1067' },
];

const identifierSchema = z.string().trim().min(2, 'Required').max(32).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, - or _ only');
const loginSchema = z.object({ identifier: identifierSchema, password: z.string().min(1, 'Enter your password') });
type LoginValues = z.infer<typeof loginSchema>;

export function passwordStrength(pw: string) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/[0-9]/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}

function PasswordInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={show ? 'text' : 'password'} className="input pr-11" />
      <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

interface VerifiedSession {
  challengeId: string;
  completionToken: string;
  accountExists: boolean;
  maskedEmail: string;
  prefill: { fullName: string; department: string | null; academicYear: string | null; section: string | null } | null;
}

function RecoveryAssistModal({ open, onOpenChange, defaultKind, defaultIdentifier }: {
  open: boolean; onOpenChange: (o: boolean) => void; defaultKind: AccountType; defaultIdentifier: string;
}) {
  const [kind, setKind] = useState<AccountType>(defaultKind);
  const [ident, setIdent] = useState(defaultIdentifier);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentMsg, setSentMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setKind(defaultKind);
      setIdent(defaultIdentifier);
      setSentMsg(null);
    }
  }, [open, defaultKind, defaultIdentifier]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/auth/recovery-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountType: kind, identifier: ident, claimedName: name, contactEmail: email, reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not submit request.');
      setSentMsg(data.message);
      setName(''); setEmail(''); setReason('');
    } catch (err) {
      toast.error('Request failed', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Administrator-assisted verification" description="Use this if your institutional email is missing, inactive, or outdated in university records.">
      {sentMsg ? (
        <div className="space-y-4 text-[14px]">
          <div className="flex gap-3 rounded-xl bg-sky p-4 text-ink">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-st-available" />
            <p>{sentMsg}</p>
          </div>
          <Button className="w-full" onClick={() => onOpenChange(false)}>Done</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="Account category" htmlFor="rec-kind">
            <select id="rec-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as AccountType)}>
              <option value="student">Student</option>
              <option value="operator">Operator</option>
              <option value="official">Official</option>
            </select>
          </Field>
          <Field label={kind === 'student' ? 'University Roll Number *' : 'Employee ID *'} htmlFor="rec-id">
            <input id="rec-id" required className="input uppercase" value={ident} onChange={(e) => setIdent(e.target.value)} />
          </Field>
          <Field label="Full name *" htmlFor="rec-name">
            <input id="rec-name" required minLength={2} className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Alternate contact email (optional)" htmlFor="rec-email">
            <input id="rec-email" type="email" className="input" placeholder="you@example.edu" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="What happened? *" htmlFor="rec-reason">
            <textarea id="rec-reason" required minLength={5} rows={3} className="input resize-none" placeholder="e.g. Did not receive verification code or institutional email changed" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={busy}>Submit request</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function AuthPage({ mode }: { mode: 'login' | 'register' | 'forgot' }) {
  const [kind, setKind] = useState<AccountType>('student');
  const cat = CATEGORIES.find((c) => c.id === kind)!;
  const navigate = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const from = (loc.state as { from?: string } | null)?.from ?? '/dashboard';
  const isLogin = mode === 'login';
  const isRegister = mode === 'register';
  const isForgot = mode === 'forgot';

  // Login form state
  const loginForm = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
  });

  // OTP Verification state (used by both Register and Forgot Password)
  const [step, setStep] = useState<'identify' | 'otp' | 'complete'>('identify');
  const [identInput, setIdentInput] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [requestMsg, setRequestMsg] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [otpInput, setOtpInput] = useState('');
  const [verified, setVerified] = useState<VerifiedSession | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [assistOpen, setAssistOpen] = useState(false);
  const strength = useMemo(() => passwordStrength(newPassword), [newPassword]);

  // Reset multi-step flow when switching between modes
  useEffect(() => {
    setStep('identify');
    setChallengeId(null);
    setRequestMsg(null);
    setOtpInput('');
    setVerified(null);
    setNewPassword('');
    setConfirmPassword('');
    loginForm.clearErrors();
  }, [mode, loginForm]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const signInAndRedirect = async (k: AccountType, ident: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(k, ident), password });
    if (error) throw error;
    await qc.invalidateQueries();
    let target = from;
    if (k !== 'student' && from === '/dashboard') {
      const { data: c } = await supabase.rpc('get_my_context');
      const ctx = c as { linked_faculty_id: string | null; assigned_faculty_ids: string[]; roles: string[] } | null;
      if (k === 'official' && ctx?.roles.includes('official') && !ctx.linked_faculty_id) target = '/claim-profile';
      if (k === 'operator' && ctx?.roles.includes('operator') && !ctx.assigned_faculty_ids?.length) target = '/operator';
    }
    navigate(target, { replace: true });
  };

  const onLoginSubmit = loginForm.handleSubmit(async (v) => {
    try {
      await signInAndRedirect(kind, v.identifier, v.password);
      toast.success('Signed in');
    } catch (e) {
      toast.error('Sign-in failed', { description: errorMessage(e) });
    }
  });

  const requestOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    const cleaned = identInput.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(cleaned)) {
      return toast.error(`Enter a valid ${cat.idLabel.toLowerCase()} (letters, numbers, - or _).`);
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: isForgot ? 'recovery' : 'register', accountType: kind, identifier: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.retryAfterSeconds) setCooldown(Number(data.retryAfterSeconds));
        throw new Error(data.error || 'Could not send verification code.');
      }
      setChallengeId(data.challengeId);
      setRequestMsg(data.message);
      setCooldown(Number(data.cooldownSeconds ?? 60));
      setOtpInput('');
      setStep('otp');
      toast.success('Verification code requested');
    } catch (err) {
      toast.error('Verification request failed', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!challengeId) return;
    if (!/^\d{6}$/.test(otpInput.trim())) {
      return toast.error('Enter the 6-digit verification code.');
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, otp: otpInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed.');
      setVerified({
        challengeId,
        completionToken: data.completionToken,
        accountExists: Boolean(data.accountExists),
        maskedEmail: data.maskedEmail,
        prefill: data.prefill ?? null,
      });
      setStep('complete');
      toast.success('Institutional identity verified');
    } catch (err) {
      toast.error('Verification failed', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const completeVerification = async (e: FormEvent) => {
    e.preventDefault();
    if (!verified) return;
    if (newPassword.length < 8 || newPassword.length > 72 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return toast.error('Password must be 8–72 characters and include letters and numbers.');
    }
    if (newPassword !== confirmPassword) {
      return toast.error('Passwords do not match.');
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: verified.challengeId,
          completionToken: verified.completionToken,
          password: newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not complete request.');

      if (isForgot) {
        toast.success('Password reset complete', { description: 'You can now sign in with your new password.' });
        navigate('/login', { replace: true });
      } else {
        await signInAndRedirect(kind, identInput.trim(), newPassword);
        toast.success(data.action === 'recovered' ? 'Account access recovered!' : 'Welcome to Campus Presence!', {
          description: data.linkedFacultyId
            ? 'Your faculty profile is verified and linked.'
            : data.assignments
              ? `You manage ${data.assignments} official(s).`
              : 'Your verified account is ready.',
        });
      }
    } catch (err) {
      toast.error(isForgot ? 'Password reset failed' : 'Registration failed', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-[calc(100dvh-72px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <aside className="relative isolate hidden overflow-hidden bg-ink lg:sticky lg:top-0 lg:-mt-[72px] lg:block lg:h-dvh lg:self-start">
        <CampusImage photo="gate" priority alt="" sizes="50vw" className="absolute inset-0 -z-20 h-full w-full" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
        <div className="flex h-full flex-col justify-end p-10 xl:p-12">
          <motion.div initial={{ opacity: 0, y: 24, filter: 'blur(8px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: 0.9, delay: 0.2, ease: [0.22, 1, 0.36, 1] }} className="glass-panel max-w-md rounded-[28px] p-8 text-white">
            <p className="font-display text-[38px] font-semibold leading-[1.05] tracking-[-0.012em] text-white">Know who’s in, <span className="font-serif italic text-[#D8BC7A]">before you walk over.</span></p>
          </motion.div>
        </div>
      </aside>
      <div className="flex items-start justify-center bg-canvas px-4 py-10 sm:py-14 lg:items-center">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-[460px]">
          <div>
            <p className="eyebrow">{isForgot ? 'Account recovery' : isRegister ? 'Verified onboarding' : 'Sign in'}</p>
            <h1 className="mt-2 text-[34px] font-semibold leading-tight tracking-[-0.012em]">
              {isForgot ? 'Reset your password' : isRegister ? 'Create your account' : 'Welcome back'}
            </h1>
            <p className="mt-2 text-[14.5px] text-muted">
              {isForgot
                ? 'Verify your institutional identity with a one-time code sent to your university email.'
                : isRegister
                  ? 'Verify your roll number or employee ID via your registered institutional email.'
                  : 'Use your roll number or employee ID.'}
            </p>

            {(isLogin || step === 'identify') && (
              <div className="mt-6 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Account category">
                {CATEGORIES.map((c) => (
                  <button key={c.id} type="button" role="radio" aria-checked={kind === c.id} onClick={() => { setKind(c.id); loginForm.clearErrors(); }}
                    className={cn('group relative isolate rounded-xl border p-3 text-left transition-[border-color,transform] duration-300 hover:-translate-y-0.5', kind === c.id ? 'border-transparent' : 'border-line bg-white/60 hover:border-navy/30')}>
                    {kind === c.id && <motion.span layoutId="category-active" className="glass absolute inset-0 -z-10 rounded-xl ring-1 ring-brand/60" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />}
                    <c.icon className={cn('h-5 w-5 transition-transform duration-300 group-hover:scale-110', kind === c.id ? 'text-gold' : 'text-muted')} />
                    <p className="mt-1.5 text-[13.5px] font-semibold">{c.label}</p>
                    <p className="hidden text-[11px] leading-tight text-muted sm:block">{c.desc}</p>
                  </button>
                ))}
              </div>
            )}

            {isLogin && (
              <form onSubmit={onLoginSubmit} className="mt-6 space-y-4" noValidate>
                <Field label={cat.idLabel} htmlFor="identifier" error={loginForm.formState.errors.identifier?.message}>
                  <input id="identifier" className="input uppercase placeholder:normal-case" placeholder={cat.placeholder} autoComplete="username" autoCapitalize="characters" {...loginForm.register('identifier')} />
                </Field>
                <Field label="Password" htmlFor="password" error={loginForm.formState.errors.password?.message}>
                  <PasswordInput id="password" autoComplete="current-password" {...loginForm.register('password')} />
                </Field>
                <div className="flex justify-end">
                  <Link to="/forgot-password" className="text-[13px] font-medium text-brand hover:underline">Forgot password?</Link>
                </div>
                <Button type="submit" size="lg" className="glass-navy glass-sheen w-full !rounded-full hover:brightness-110" loading={loginForm.formState.isSubmitting}>Sign in</Button>
              </form>
            )}

            {!isLogin && step === 'identify' && (
              <form onSubmit={requestOtp} className="mt-6 space-y-4" noValidate>
                <Field label={cat.idLabel} htmlFor="verify-identifier" hint="We will send a 6-digit verification code to the institutional email registered against this ID.">
                  <input id="verify-identifier" className="input uppercase placeholder:normal-case" placeholder={cat.placeholder} autoComplete="username" autoCapitalize="characters" value={identInput} onChange={(e) => setIdentInput(e.target.value)} required />
                </Field>
                <Button type="submit" size="lg" className="glass-navy glass-sheen w-full !rounded-full hover:brightness-110" loading={busy}>
                  <Mail className="h-4 w-4" /> Send verification code
                </Button>
                <button type="button" onClick={() => setAssistOpen(true)} className="flex w-full items-center justify-center gap-1.5 text-[13px] font-medium text-muted hover:text-brand">
                  <HelpCircle className="h-4 w-4" /> Email missing or outdated? Request admin assistance
                </button>
              </form>
            )}

            {!isLogin && step === 'otp' && (
              <form onSubmit={verifyOtp} className="mt-6 space-y-4" noValidate>
                <div className="rounded-xl border border-line bg-white p-4 text-[13.5px] text-ink-2">
                  <p>{requestMsg}</p>
                  <p className="mt-1 text-[12px] text-muted">ID: <strong className="font-mono text-ink">{identInput.trim().toUpperCase()}</strong> · Code valid for 10 minutes.</p>
                </div>
                <Field label="6-digit verification code" htmlFor="otp-code">
                  <input id="otp-code" inputMode="numeric" pattern="[0-9]*" maxLength={6} autoComplete="one-time-code" className="input text-center font-mono text-[22px] tracking-[0.35em]" placeholder="000000" value={otpInput} onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))} required autoFocus />
                </Field>
                <Button type="submit" size="lg" className="glass-navy glass-sheen w-full !rounded-full hover:brightness-110" loading={busy}>
                  Verify code
                </Button>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <button type="button" onClick={() => setStep('identify')} className="inline-flex items-center gap-1 text-muted hover:text-ink">
                    <ArrowLeft className="h-3.5 w-3.5" /> Change ID
                  </button>
                  <button type="button" disabled={cooldown > 0 || busy} onClick={() => requestOtp()} className="font-semibold text-brand disabled:opacity-50 hover:underline">
                    {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
                  </button>
                </div>
                <button type="button" onClick={() => setAssistOpen(true)} className="flex w-full items-center justify-center gap-1.5 border-t border-line pt-3 text-[12.5px] text-muted hover:text-brand">
                  <HelpCircle className="h-4 w-4" /> Didn't receive the email? Request admin-assisted verification
                </button>
              </form>
            )}

            {!isLogin && step === 'complete' && verified && (
              <form onSubmit={completeVerification} className="mt-6 space-y-4" noValidate>
                <div className="flex items-start gap-2.5 rounded-xl border border-st-available/30 bg-[#E4EEE1]/60 p-3.5 text-[13px] text-ink">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-st-available" />
                  <div>
                    <p className="font-semibold">Verified via {verified.maskedEmail}</p>
                    {verified.accountExists && isRegister && (
                      <p className="mt-0.5 text-ink-2">An account for this ID already exists. Set a new password below to recover access and sign in, or <Link to="/login" className="font-semibold text-brand underline">sign in with your current password</Link>.</p>
                    )}
                    {!verified.accountExists && isForgot && (
                      <p className="mt-0.5 text-st-unavailable">No existing account was found for this ID. Switch to Create Account to finish registering.</p>
                    )}
                  </div>
                </div>

                {!verified.accountExists && isRegister && verified.prefill && (
                  <div className="rounded-xl border border-line bg-white p-4 text-[13.5px]" data-testid="authoritative-registry-card">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Authoritative university record</p>
                    <p className="mt-1 text-[15px] font-semibold text-ink">{verified.prefill.fullName}</p>
                    <p className="mt-0.5 text-[13px] text-ink-2">
                      {[
                        verified.prefill.department && `Department: ${verified.prefill.department}`,
                        verified.prefill.academicYear && `Year: ${verified.prefill.academicYear}`,
                        verified.prefill.section && `Section: ${verified.prefill.section}`,
                      ].filter(Boolean).join(' · ') || `${kind === 'student' ? 'Roll No.' : 'Employee ID'}: ${identInput.trim().toUpperCase()}`}
                    </p>
                    <p className="mt-1.5 text-[12px] text-muted">Institutional details come directly from the university registry. Contact an administrator if any detail requires correction.</p>
                  </div>
                )}

                <Field label={verified.accountExists || isForgot ? 'New password' : 'Create password'} htmlFor="new-password">
                  <PasswordInput id="new-password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
                </Field>
                <div className="flex gap-1" aria-label={`Password strength ${strength} of 4`}>
                  {[0, 1, 2, 3].map((i) => <span key={i} className="h-1.5 flex-1 rounded-full transition-colors" style={{ background: i < strength ? ['#9B2C2C', '#A6582A', '#B07A1E', '#2F6B3F'][strength - 1] : '#E2D9C6' }} />)}
                </div>
                <Field label="Confirm password" htmlFor="confirm-password">
                  <PasswordInput id="confirm-password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
                </Field>

                <Button type="submit" size="lg" className="glass-navy glass-sheen w-full !rounded-full hover:brightness-110" loading={busy} disabled={isForgot && !verified.accountExists}>
                  <KeyRound className="h-4 w-4" /> {isForgot || verified.accountExists ? 'Update password & continue' : 'Create verified account'}
                </Button>
                {isRegister && !verified.accountExists && (
                  <p className="text-center text-[12px] text-muted">
                    By registering you agree to our <Link to="/terms" className="underline hover:text-brand">Terms of Use</Link> and <Link to="/privacy" className="underline hover:text-brand">Privacy Policy</Link>.
                  </p>
                )}
              </form>
            )}

            <p className="mt-6 border-t border-line pt-4 text-center text-[14px] text-ink-2">
              {isRegister ? (
                <>Already registered? <Link to="/login" className="font-semibold text-brand hover:underline">Sign in</Link></>
              ) : isForgot ? (
                <>Remembered your password? <Link to="/login" className="font-semibold text-brand hover:underline">Back to sign in</Link></>
              ) : (
                <>New to Campus Presence? <Link to="/register" className="font-semibold text-brand hover:underline">Create an account</Link></>
              )}
            </p>
          </div>
          {kind !== 'student' && isRegister && (
            <p className="mt-4 rounded-xl border border-line bg-white p-4 text-[12.5px] text-ink-2">
              <strong>Institutional verification:</strong> {kind === 'official' ? 'Official accounts require an active Employee ID in the university registry.' : 'Operator accounts require administrator-approved operator access in the employee registry.'}
            </p>
          )}
        </motion.div>
      </div>
      <RecoveryAssistModal open={assistOpen} onOpenChange={setAssistOpen} defaultKind={kind} defaultIdentifier={identInput.trim().toUpperCase()} />
    </div>
  );
}

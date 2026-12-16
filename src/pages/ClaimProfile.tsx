import { Link, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { BadgeCheck, Building2, ShieldAlert } from 'lucide-react';
import { Button, Card } from '@/components/ui';
import { Avatar } from '@/components/faculty/FacultyParts';
import { useAuth } from '@/contexts/AuthContext';
import { useClaimedIds, useClaimProfile } from '@/features/identity/api';
import { useFacultyMap, type Faculty } from '@/features/faculty/api';

/** Verified profile-claiming panel: an official can claim ONLY the profile mapped to their verified Employee ID. */
export function ClaimProfilePanel({ onDone }: { onDone?: () => void }) {
  const { ctx } = useAuth();
  const byId = useFacultyMap();
  const { data: claimed } = useClaimedIds();
  const claim = useClaimProfile();

  const eligible: Faculty | undefined = ctx?.eligible_faculty_id ? byId.get(ctx.eligible_faculty_id) : undefined;
  const alreadyLinkedElsewhere = eligible ? claimed?.has(eligible.id) && ctx?.linked_faculty_id !== eligible.id : false;

  if (!eligible) {
    return (
      <Card className="p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
          <div>
            <h3 className="text-[17px] font-semibold">Directory profile mapping pending</h3>
            <p className="mt-1 text-[14px] text-ink-2">
              Your Employee ID <strong>{ctx?.profile?.identifier}</strong> is verified, but it has not been mapped to a specific Cabin Directory profile yet. For security, officials can only link to the directory profile assigned to their Employee ID.
            </p>
            <p className="mt-2 text-[13px] text-muted">
              Ask the Campus Presence administrator to link your Employee ID to your faculty profile in <strong>Admin → Employee registry</strong>, or submit a request via the <Link to="/help" className="font-semibold text-brand hover:underline">Help Center</Link>.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-5 sm:p-6">
      <p className="eyebrow">Verified directory match</p>
      <div className="mt-3 flex flex-col items-start gap-4 rounded-xl bg-canvas p-4 sm:flex-row sm:items-center">
        <Avatar name={eligible.display_name} src={eligible.photo_url} size={72} status={eligible.effective_status} />
        <div className="min-w-0 flex-1">
          <p className="text-[18px] font-semibold">{eligible.display_name}</p>
          <p className="text-[13.5px] text-ink-2">{eligible.designation}</p>
          <p className="text-[13px] text-muted">{eligible.department_name}</p>
          {(eligible.cabin || eligible.building) && (
            <p className="mt-1 inline-flex items-center gap-1 text-[12.5px] text-muted">
              <Building2 className="h-3.5 w-3.5" />{[eligible.cabin, eligible.building].filter(Boolean).join(', ')}
            </p>
          )}
        </div>
      </div>
      {alreadyLinkedElsewhere ? (
        <p className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-st-unavailable">
          This faculty profile is currently linked to another account. Contact the Campus Presence administrator to resolve duplicate claims.
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-muted">Matched to Employee ID <strong>{ctx?.profile?.identifier}</strong>. Linking is recorded in the audit log.</p>
          <Button loading={claim.isPending} onClick={() => claim.mutate(eligible.id, { onSuccess: () => onDone?.() })}>
            <BadgeCheck className="h-4 w-4" /> Confirm &amp; link profile
          </Button>
        </div>
      )}
    </Card>
  );
}

export default function ClaimProfilePage() {
  const { ctx, isOfficial } = useAuth();
  const navigate = useNavigate();
  const byId = useFacultyMap();
  const linked = ctx?.linked_faculty_id ? byId.get(ctx.linked_faculty_id) : undefined;

  return (
    <div className="mx-auto max-w-2xl py-2">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
        <p className="eyebrow">Official account setup</p>
        <h1 className="mt-2 font-display text-[30px] font-semibold leading-tight sm:text-[36px]">Link your verified faculty profile</h1>
        <p className="mt-2 text-[15px] text-ink-2">Profiles are bound strictly to your verified Employee ID so nobody can claim another faculty member’s profile.</p>
      </motion.div>

      {!isOfficial ? (
        <Card className="mt-6 p-5 text-[14px] text-ink-2">Only official accounts link a faculty profile. Operators manage officials assigned by an administrator on <Link to="/operator" className="font-semibold text-brand">My Assigned Officials</Link>.</Card>
      ) : (
        <div className="mt-6 space-y-4">
          {linked ? (
            <Card className="flex items-center gap-4 p-4">
              <Avatar name={linked.display_name} src={linked.photo_url} size={52} status={linked.effective_status} />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-st-available">Verified &amp; linked</p>
                <p className="truncate font-semibold">{linked.display_name}</p>
              </div>
              <Button size="sm" onClick={() => navigate('/availability')}>Update availability</Button>
            </Card>
          ) : (
            <ClaimProfilePanel onDone={() => navigate('/availability')} />
          )}
        </div>
      )}
    </div>
  );
}

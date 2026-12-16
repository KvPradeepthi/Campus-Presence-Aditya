import { CheckCircle2, XCircle, Users, UtensilsCrossed, Plane, HelpCircle, type LucideIcon } from 'lucide-react';

export type AvailabilityStatus = 'available' | 'unavailable' | 'in_meeting' | 'at_lunch' | 'on_leave';
export type EffectiveStatus = AvailabilityStatus | 'unconfirmed';

export const STATUS_META: Record<EffectiveStatus, { label: string; color: string; bg: string; fg: string; icon: LucideIcon; description: string }> = {
  available: { label: 'Available', color: '#2F6B3F', bg: '#E4EEE1', fg: '#1F4A2B', icon: CheckCircle2, description: 'In the cabin and available to meet' },
  unavailable: { label: 'Unavailable', color: '#9B2C2C', bg: '#F5E1DD', fg: '#6E1F1F', icon: XCircle, description: 'Not available right now' },
  in_meeting: { label: 'In a meeting', color: '#B07A1E', bg: '#F5EAD2', fg: '#6F4C12', icon: Users, description: 'Attending a meeting' },
  at_lunch: { label: 'At lunch', color: '#A6582A', bg: '#F4E3D6', fg: '#6C3517', icon: UtensilsCrossed, description: 'On a lunch break' },
  on_leave: { label: 'On leave', color: '#6B6F66', bg: '#ECEAE3', fg: '#3D4038', icon: Plane, description: 'On leave today' },
  unconfirmed: { label: 'Unconfirmed', color: '#A39E90', bg: '#F3EFE6', fg: '#5A574D', icon: HelpCircle, description: 'No availability confirmed today' },
};

/** Order of options in the status picker: the four primary options first, then At lunch. */
export const PICKER_STATUSES: AvailabilityStatus[] = ['available', 'unavailable', 'in_meeting', 'on_leave', 'at_lunch'];
export const FILTER_STATUSES: EffectiveStatus[] = ['available', 'unavailable', 'in_meeting', 'at_lunch', 'on_leave', 'unconfirmed'];

/** Client-side mirror of public.effective_status — expiry is enforced server-side too. */
export function effectiveStatus(status: AvailabilityStatus | null | undefined, expiresAt: string | null | undefined, now = Date.now()): EffectiveStatus {
  if (!status || !expiresAt || new Date(expiresAt).getTime() <= now) return 'unconfirmed';
  return status;
}

export const ATTENDANCE_META = {
  present: { label: 'Present', color: '#2F6B3F', bg: '#E4EEE1', fg: '#1F4A2B' },
  absent: { label: 'Absent', color: '#9B2C2C', bg: '#F5E1DD', fg: '#6E1F1F' },
  unmarked: { label: 'Unmarked', color: '#A39E90', bg: '#EFEADF', fg: '#5A574D' },
} as const;

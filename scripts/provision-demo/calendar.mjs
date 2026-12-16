// Seeds a fictional week of calendar events for the demo official (idempotent: replaces previous demo events).
//   node scripts/provision-demo/calendar.mjs
import { readCreds, signIn } from './provision.mjs';

const official = await signIn(readCreds(), 'official');
const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + ([0, 6].includes(new Date().getDay()) ? 7 : 0));
const at = (day, h, m = 0) => { const d = new Date(monday); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.toISOString(); };
const events = [
  { title: 'Department review (Demo)', category: 'meeting', starts_at: at(0, 10), ends_at: at(0, 11, 30), location: 'Board room, Admin block', visibility: 'public', auto_status: 'in_meeting' },
  { title: 'Data Structures lecture (Demo)', category: 'class', starts_at: at(0, 14), ends_at: at(0, 15), location: 'Room 204', visibility: 'private', auto_status: 'unavailable' },
  { title: 'Project reviews — open hour (Demo)', category: 'event', starts_at: at(1, 11), ends_at: at(1, 12), location: 'HoD cabin', visibility: 'public', auto_status: null },
  { title: 'Academic council (Demo)', category: 'meeting', starts_at: at(2, 9, 30), ends_at: at(2, 12), location: 'Senate hall', visibility: 'public', auto_status: 'in_meeting' },
  { title: 'Data Structures lecture (Demo)', category: 'class', starts_at: at(2, 14), ends_at: at(2, 15), location: 'Room 204', visibility: 'private', auto_status: 'unavailable' },
  { title: 'Internal marks submission (Demo)', category: 'deadline', starts_at: at(3, 16), ends_at: at(3, 16, 30), visibility: 'private', auto_status: null },
  { title: 'Industry guest talk (Demo)', category: 'event', starts_at: at(3, 11), ends_at: at(3, 12, 30), location: 'Auditorium', visibility: 'public', auto_status: 'unavailable' },
  { title: 'Conference leave (Demo)', category: 'leave', all_day: true, starts_at: at(4, 0), ends_at: at(5, 0), visibility: 'public', auto_status: 'on_leave' },
];
await official.from('official_events').delete().like('title', '%(Demo)');
const { error } = await official.from('official_events').insert(events.map((e) => ({ all_day: false, ...e })));
console.log(error ? `✗ ${error.message}` : `✓ seeded ${events.length} demo events for the week of ${monday.toDateString()}`);
process.exit(error ? 1 : 0);

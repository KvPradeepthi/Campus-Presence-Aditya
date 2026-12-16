import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card } from '@/components/ui';
import { pct } from '@/lib/utils';

export interface SessionSummary { session_id: string; program_id: string; session_date: string; label: string; expected: number; present: number; absent: number; unmarked: number }
interface Program { id: string; title: string }

const C = { present: '#2F6B3F', absent: '#9B2C2C', unmarked: '#A39E90', brand: '#1F4D3A', orange: '#7A2E2E' };
const tip = { contentStyle: { borderRadius: 10, border: '1px solid #E2D9C6', fontFamily: 'Jost Variable, sans-serif', fontSize: 12 } };

export function DistributionDonut({ present, absent, unmarked }: { present: number; absent: number; unmarked: number }) {
  const data = [{ name: 'Present', value: present, c: C.present }, { name: 'Absent', value: absent, c: C.absent }, { name: 'Unmarked', value: unmarked, c: C.unmarked }];
  const total = present + absent + unmarked;
  return (
    <figure className="relative h-56" aria-label={`Attendance distribution: ${present} present, ${absent} absent, ${unmarked} unmarked`}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={2} stroke="none" animationDuration={600}>
            {data.map((d) => <Cell key={d.name} fill={d.c} />)}
          </Pie>
          <Tooltip {...tip} />
        </PieChart>
      </ResponsiveContainer>
      <figcaption className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        <span><span className="block text-[24px] font-bold">{pct(present, total)}%</span><span className="text-[11px] text-muted">present</span></span>
      </figcaption>
    </figure>
  );
}

export function DepartmentBars({ rows }: { rows: { department: string; present: number; absent: number; unmarked: number }[] }) {
  return (
    <div className="h-64" role="img" aria-label="Department-wise attendance bar chart">
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2D9C6" />
          <XAxis dataKey="department" tick={{ fontSize: 11 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip {...tip} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="present" stackId="a" fill={C.present} name="Present" radius={[0, 0, 0, 0]} />
          <Bar dataKey="absent" stackId="a" fill={C.absent} name="Absent" />
          <Bar dataKey="unmarked" stackId="a" fill={C.unmarked} name="Unmarked" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendLine({ sessions }: { sessions: SessionSummary[] }) {
  const data = [...sessions].sort((a, b) => a.session_date.localeCompare(b.session_date)).map((s) => ({ name: `${s.session_date.slice(5)} ${s.label.split(' ')[0]}`, attendance: pct(s.present, s.expected), completion: pct(s.present + s.absent, s.expected) }));
  return (
    <div className="h-64" role="img" aria-label="Attendance trend across sessions">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2D9C6" />
          <XAxis dataKey="name" tick={{ fontSize: 11 }} />
          <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
          <Tooltip {...tip} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="attendance" name="Attendance %" stroke={C.brand} strokeWidth={2.5} dot={{ r: 3 }} />
          <Line type="monotone" dataKey="completion" name="Marked %" stroke={C.orange} strokeWidth={2} strokeDasharray="5 4" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MorningEvening({ sessions }: { sessions: SessionSummary[] }) {
  const groups = ['Morning', 'Afternoon', 'Evening'].map((g) => {
    const s = sessions.filter((x) => x.label.toLowerCase().includes(g.toLowerCase()));
    const exp = s.reduce((a, x) => a + x.expected, 0);
    return { name: g, attendance: pct(s.reduce((a, x) => a + x.present, 0), exp), sessions: s.length };
  }).filter((g) => g.sessions > 0);
  if (!groups.length) return <p className="py-8 text-center text-[13px] text-muted">Name sessions “Morning …” / “Evening …” to compare them.</p>;
  return (
    <div className="h-56" role="img" aria-label="Morning versus evening attendance">
      <ResponsiveContainer>
        <BarChart data={groups} margin={{ left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2D9C6" />
          <XAxis dataKey="name" tick={{ fontSize: 12 }} />
          <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
          <Tooltip {...tip} />
          <Bar dataKey="attendance" name="Attendance %" radius={[6, 6, 0, 0]}>{groups.map((g, i) => <Cell key={g.name} fill={[C.brand, C.orange, '#1C1F1A'][i]} />)}</Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function OverviewCharts({ sessions, programs }: { sessions: SessionSummary[]; programs: Program[] }) {
  const byProgram = programs.map((p) => {
    const s = sessions.filter((x) => x.program_id === p.id);
    const exp = s.reduce((a, x) => a + x.expected, 0);
    return { name: p.title.length > 22 ? p.title.slice(0, 21) + '…' : p.title, attendance: pct(s.reduce((a, x) => a + x.present, 0), exp) };
  });
  const tot = sessions.reduce((a, s) => ({ present: a.present + s.present, absent: a.absent + s.absent, unmarked: a.unmarked + s.unmarked }), { present: 0, absent: 0, unmarked: 0 });
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-3">
      <Card className="p-5"><h3 className="text-[18px] font-semibold">All sessions — distribution</h3><DistributionDonut {...tot} /></Card>
      <Card className="p-5 lg:col-span-2"><h3 className="text-[18px] font-semibold">Program comparison (attendance %)</h3>
        <div className="h-56" role="img" aria-label="Attendance by program">
          <ResponsiveContainer><BarChart data={byProgram} margin={{ left: -16 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2D9C6" /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} /><Tooltip {...tip} /><Bar dataKey="attendance" name="Attendance %" fill={C.brand} radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}

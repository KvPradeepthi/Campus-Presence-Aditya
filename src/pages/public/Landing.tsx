import { useRef } from 'react';
import { Link } from 'react-router';
import { motion, useScroll, useTransform } from 'motion/react';
import { ArrowRight, Bot, CalendarClock, ChevronRight, ClipboardCheck, MapPin, Radio } from 'lucide-react';
import { CampusImage } from '@/components/media/CampusImage';

const ease = [0.28, 0.11, 0.32, 1] as const;
const rise = (delay: number) => ({ initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 1, delay, ease } });
const reveal = (delay = 0) => ({ initial: { opacity: 0, y: 28 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-80px' }, transition: { duration: 0.9, delay, ease } });

const FEATURES = [
  { icon: Radio, title: 'Live status', text: 'One status, seen by all.' },
  { icon: CalendarClock, title: 'Smart calendar', text: 'Meetings set your status.' },
  { icon: ClipboardCheck, title: 'Placements', text: 'Rosters, sessions, reports.' },
  { icon: Bot, title: 'Ask Campus', text: 'Answers from live data.' },
];

const STATS = [
  { value: '460', label: 'Faculty' },
  { value: '16', label: 'Departments' },
  { value: 'Live', label: 'Real-time' },
  { value: '5 PM', label: 'Daily reset' },
];

export default function Landing() {
  const heroRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ['start end', 'end start'] });
  const scale = useTransform(scrollYProgress, [0, 0.45], [0.9, 1]);
  const radius = useTransform(scrollYProgress, [0, 0.45], [40, 28]);
  const imgY = useTransform(scrollYProgress, [0, 1], ['-4%', '6%']);

  return (
    <div className="overflow-x-clip">
      {/* Hero */}
      <section className="mx-auto max-w-[1280px] px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
        <motion.p {...rise(0.05)} className="eyebrow flex items-center justify-center gap-3"><span aria-hidden className="h-px w-10 bg-gold/60" />Aditya University<span aria-hidden className="h-px w-10 bg-gold/60" /></motion.p>
        <h1 className="mx-auto mt-4 max-w-4xl text-[54px] font-semibold leading-[0.95] tracking-[-0.015em] sm:text-[88px] lg:text-[108px]">
          <motion.span {...rise(0.12)} className="block">Know who’s in.</motion.span>
          <motion.span {...rise(0.24)} className="block font-serif italic text-brand">Before you walk over.</motion.span>
        </h1>
        <motion.p {...rise(0.38)} className="mx-auto mt-6 max-w-xl text-[18px] text-muted sm:text-[20px]">
          Live faculty availability for the whole campus.
        </motion.p>
        <motion.div {...rise(0.5)} className="mt-9 flex flex-wrap items-center justify-center gap-x-7 gap-y-4">
          <Link to="/login" className="glass-navy glass-sheen inline-flex items-center gap-2 rounded-full px-7 py-3 text-[16px] font-medium text-white transition-transform duration-300 hover:scale-[1.03] active:scale-[0.98]">
            Sign in
          </Link>
          <Link to="/register" className="group inline-flex items-center gap-1 text-[16px] font-medium text-brand">
            Create an account <ChevronRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
          </Link>
        </motion.div>
      </section>

      {/* Hero photograph: grows into place as you scroll, with a live presence card floating on glass */}
      <section ref={heroRef} className="mx-auto max-w-[1280px] px-4 sm:px-6">
        <motion.div style={{ scale, borderRadius: radius }} initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1.2, delay: 0.55, ease }}
          className="relative mx-auto aspect-[4/5] max-w-[1216px] overflow-hidden shadow-[0_40px_120px_-40px_rgb(0_0_0/0.35)] will-change-transform sm:aspect-[16/9]">
          <motion.div style={{ y: imgY }} className="absolute inset-[-6%_0]">
            <CampusImage photo="aerial" priority sizes="(min-width: 1280px) 1216px, 100vw" className="h-full w-full" />
          </motion.div>
          <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/35 to-transparent" />
          <motion.div initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.9, delay: 1.2, ease }}
            className="glass-card absolute bottom-4 left-4 right-4 flex items-center gap-3 rounded-[22px] p-3.5 text-left sm:bottom-8 sm:left-8 sm:right-auto sm:w-[340px]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand text-[15px] font-semibold text-white">AR</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">Dr. Ananya Rao</span>
              <span className="flex items-center gap-1.5 text-[13px] text-muted"><MapPin className="h-3.5 w-3.5" /> Cabin D-204 · Demo Block</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7EFE4] px-2.5 py-1 text-[12px] font-semibold text-st-available">
              <span className="pulse-ring h-2 w-2 rounded-full bg-st-available text-st-available" /> Available
            </span>
          </motion.div>
        </motion.div>
      </section>

      {/* Numbers */}
      <section className="mx-auto grid max-w-[1100px] grid-cols-2 gap-y-10 px-4 py-20 sm:px-6 md:grid-cols-4 md:py-28">
        {STATS.map((s, i) => (
          <motion.div key={s.label} {...reveal(i * 0.08)} className="text-center">
            <p className="font-display text-[48px] font-semibold leading-none text-brand lining-nums sm:text-[62px]">{s.value}</p>
            <p className="mx-auto mt-3 max-w-[180px] text-[12px] uppercase tracking-[0.16em] text-muted">{s.label}</p>
          </motion.div>
        ))}
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-24 bg-subtle py-20 md:py-24">
        <div className="mx-auto max-w-[1100px] px-4 sm:px-6">
          <motion.h2 {...reveal()} className="text-center text-[40px] font-semibold leading-[1.05] tracking-[-0.012em] sm:text-[54px]">
            Everything in <span className="font-serif italic text-brand">one place.</span>
          </motion.h2>
          <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f, i) => <Tile key={f.title} delay={i * 0.06} {...f} />)}
          </div>
        </div>
      </section>

      {/* The campus */}
      <section className="mx-auto grid max-w-[1100px] items-center gap-10 px-4 py-20 sm:px-6 md:grid-cols-[1fr_1.15fr] md:gap-16 md:py-28">
        <motion.div {...reveal()}>
          <p className="eyebrow">Aditya University</p>
          <h2 className="mt-3 text-[42px] font-semibold leading-[1.05] tracking-[-0.012em] sm:text-[58px]">
            One campus. <span className="font-serif italic text-brand">Always in sync.</span>
          </h2>
          <Link to="/help" className="group mt-6 inline-flex items-center gap-1 text-[16px] font-medium text-brand">
            See how it works <ChevronRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
          </Link>
        </motion.div>
        <motion.div {...reveal(0.1)} className="overflow-hidden rounded-[28px] shadow-[0_30px_80px_-40px_rgb(0_0_0/0.4)]">
          <CampusImage photo="gate" sizes="(min-width: 1100px) 560px, (min-width: 768px) 52vw, 100vw" className="aspect-[4/3] w-full" />
        </motion.div>
      </section>

      {/* Closing call to action */}
      <section className="px-4 pb-24 sm:px-6">
        <motion.div {...reveal()} className="mx-auto max-w-[1100px] rounded-[28px] bg-navy px-6 py-16 ring-1 ring-inset ring-gold/30 text-center text-white sm:py-20">
          <h2 className="text-[40px] font-semibold leading-tight tracking-[-0.012em] text-white sm:text-[58px]">
            Stop walking to <span className="font-serif italic text-[#D8BC7A]">empty cabins.</span>
          </h2>
          <Link to="/register" className="glass-navy glass-sheen mt-8 inline-flex items-center gap-2 rounded-full px-7 py-3 text-[16px] font-medium text-white transition-transform duration-300 hover:scale-[1.03]">
            Get started <ArrowRight className="h-4 w-4" />
          </Link>
        </motion.div>
      </section>
    </div>
  );
}

function Tile({ icon: Icon, title, text, delay }: { icon: typeof Radio; title: string; text: string; delay: number }) {
  return (
    <motion.div {...reveal(delay)} className="lift rounded-[24px] bg-white p-6 shadow-[var(--shadow-card)]">
      <span className="glass-navy grid h-10 w-10 place-items-center rounded-xl text-white"><Icon className="h-[18px] w-[18px]" /></span>
      <h3 className="mt-5 text-[25px] font-semibold tracking-[-0.01em]">{title}</h3>
      <p className="mt-1 text-[15px] text-muted">{text}</p>
    </motion.div>
  );
}

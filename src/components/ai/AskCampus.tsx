import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bot, Copy, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';

interface Msg { role: 'user' | 'assistant'; content: string; mode?: string }

/** Minimal safe renderer: **bold** and bullet lines. No HTML injection (React escapes text). */
function Rich({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        const parts: ReactNode[] = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((p, j) =>
          p.startsWith('**') ? <strong key={j}>{p.slice(2, -2)}</strong> : p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <em key={j}>{p.slice(1, -1)}</em> : p,
        );
        const bullet = /^\s*[•\-*]\s+/.test(line);
        return bullet ? <p key={i} className="pl-3 -indent-3">{parts}</p> : <p key={i}>{parts}</p>;
      })}
    </div>
  );
}

function useChat() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const next: Msg[] = [...messages, { role: 'user', content: q }];
    setMessages([...next, { role: 'assistant', content: '' }]);
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), 35_000);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })) }),
        signal: ctrl.signal,
      });
      const mode = res.headers.get('X-Ask-Mode') ?? undefined;
      if (!res.ok || !res.body) {
        const msg = res.status === 404 ? 'Ask Campus runs as a server function — it is available on the deployed site (or with `vercel dev`).' : (await res.text()) || 'Ask Campus is unavailable right now.';
        setMessages([...next, { role: 'assistant', content: msg, mode: 'error' }]);
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let acc = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        setMessages([...next, { role: 'assistant', content: acc, mode }]);
      }
      if (!acc.trim()) setMessages([...next, { role: 'assistant', content: "I couldn't produce an answer — please rephrase your question.", mode: 'error' }]);
    } catch (e) {
      const aborted = (e as Error).name === 'AbortError';
      setMessages([...next, { role: 'assistant', content: aborted ? 'The request timed out. Please try again.' : 'Network error — please check your connection.', mode: 'error' }]);
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }
  return { messages, busy, send, reset: () => { abortRef.current?.abort(); setMessages([]); } };
}

export function ChatPanel({ compact = false }: { compact?: boolean }) {
  const { ctx, isOperator } = useAuth();
  const { messages, busy, send, reset } = useChat();
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const suggestions = ctx?.can_manage_placements
    ? ['How many students are absent in today\'s IBM session?', 'Compare Morning and Evening attendance', 'Is the Registrar available?']
    : isOperator
      ? ['Are my assigned officials available?', 'Who is the Vice-Chancellor?', 'How do I use Campus Presence?']
      : ['Is Dr. M V Rajesh available now?', 'Which IT faculty members are currently available?', 'Which senior officials are available?', 'Who is the Registrar?'];

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    send(input);
    setInput('');
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  return (
    <div className={cn('flex flex-col', compact ? 'h-full' : 'card h-[70dvh] min-h-[480px]')}>
      <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {messages.length === 0 && (
          <div className="py-4 text-center">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky text-brand"><Sparkles className="h-6 w-6" /></div>
            <p className="mt-3 text-[15px] font-semibold">Ask about live campus availability</p>
            <p className="mt-1 text-[13px] text-muted">Answers come from the live Campus Presence database.</p>
            <div className="mt-4 flex flex-col gap-2">
              {suggestions.map((s) => (
                <button key={s} onClick={() => send(s)} className="rounded-xl border border-line bg-white px-3 py-2 text-left text-[13px] text-ink-2 transition hover:border-brand/40 hover:text-brand">{s}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cn('group relative max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[14px] leading-relaxed', m.role === 'user' ? 'bg-brand text-white' : m.mode === 'error' ? 'bg-red-50 text-red-800' : 'bg-subtle text-ink')}>
              {m.role === 'assistant' && !m.content ? (
                <span className="inline-flex gap-1" aria-label="Thinking"><span className="h-2 w-2 animate-bounce rounded-full bg-muted" /><span className="h-2 w-2 animate-bounce rounded-full bg-muted [animation-delay:120ms]" /><span className="h-2 w-2 animate-bounce rounded-full bg-muted [animation-delay:240ms]" /></span>
              ) : (
                <Rich text={m.content} />
              )}
              {m.role === 'assistant' && m.content && (
                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted">
                  {m.mode && m.mode !== 'error' && <span>{m.mode === 'lookup' ? 'Live database lookup' : m.mode === 'generative' ? 'AI answer · grounded in live data' : 'Lookup mode'}</span>}
                  <button onClick={() => { navigator.clipboard.writeText(m.content); toast.success('Copied'); }} className="inline-flex items-center gap-1 hover:text-brand" aria-label="Copy response"><Copy className="h-3 w-3" /> Copy</button>
                </div>
              )}
            </div>
          </motion.div>
        ))}
        <div ref={endRef} />
      </div>
      <form onSubmit={submit} className="flex items-center gap-2 border-t border-line p-3">
        {messages.length > 0 && (
          <button type="button" onClick={reset} className="rounded-lg p-2 text-muted hover:bg-subtle hover:text-ink" aria-label="Reset conversation"><RotateCcw className="h-4 w-4" /></button>
        )}
        <input className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about faculty availability…" maxLength={500} aria-label="Ask Campus question" />
        <button type="submit" disabled={busy || !input.trim()} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand text-white transition hover:bg-brand-deep disabled:opacity-50" aria-label="Send">
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

export function AskCampusWidget() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.97 }} transition={{ duration: 0.22 }}
            className="glass-card fixed bottom-20 right-3 z-40 flex h-[min(600px,calc(100dvh-110px))] w-[min(400px,calc(100vw-24px))] flex-col overflow-hidden rounded-3xl sm:right-6"
            role="dialog" aria-label="Ask Campus assistant"
          >
            <div className="flex items-center justify-between bg-gradient-to-r from-navy to-brand px-4 py-3 text-white">
              <div className="flex items-center gap-2"><Bot className="h-5 w-5 text-gold" /><div><p className="text-[14px] font-semibold">Ask Campus</p><p className="text-[11px] text-white/70">AI assistant · live campus data</p></div></div>
              <button onClick={() => setOpen(false)} className="rounded-lg p-1 hover:bg-white/10" aria-label="Close Ask Campus"><X className="h-5 w-5" /></button>
            </div>
            <ChatPanel compact />
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}
        onClick={() => setOpen((o) => !o)}
        className="glass-navy glass-sheen no-print fixed bottom-4 right-3 z-40 flex items-center gap-2 rounded-full px-4 py-3 text-[14px] font-semibold text-white sm:right-6"
        aria-expanded={open} aria-label="Open Ask Campus assistant"
      >
        <Bot className="h-5 w-5 text-gold" /> <span className="hidden sm:inline">Ask Campus</span>
      </motion.button>
    </>
  );
}

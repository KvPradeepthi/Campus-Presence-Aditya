export function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export function initials(name: string | null | undefined) {
  const parts = (name ?? '').replace(/^(dr|mr|mrs|ms|prof|sri|smt)\.?\s+/i, '').split(/[\s.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

/** Vercel Image Optimization for remote faculty photos (originals can be several MB). */
export function optimizedPhoto(url: string | null | undefined, width: 96 | 192 | 384 = 192) {
  if (!url) return null;
  if (import.meta.env.DEV || typeof window === 'undefined') return url;
  return `/_vercel/image?url=${encodeURIComponent(url)}&w=${width}&q=70`;
}

export const pct = (num: number, den: number) => (den > 0 ? Math.round((1000 * num) / den) / 10 : 0);

export function normalizeSearch(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^(dr|mr|mrs|ms|prof)\.?\s+/, '').replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Small Levenshtein for typo-tolerant faculty search (bounded). */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const DESIGNATION_ALIASES: Record<string, string[]> = {
  vc: ['vice chancellor'], 'vice chancellor': ['vice chancellor'], pvc: ['pro vice-chancellor', 'pro vice chancellor'],
  hod: ['hod', 'head'], dean: ['dean'], registrar: ['registrar'], principal: ['principal'],
  prof: ['professor'], 'asst prof': ['assistant professor'], 'assoc prof': ['associate professor'],
};

/** Score a faculty search document against a query; 0 = no match. */
export function searchScore(doc: string, name: string, query: string): number {
  const q = normalizeSearch(query);
  if (!q) return 1;
  const d = normalizeSearch(doc);
  const n = normalizeSearch(name);
  if (n.startsWith(q)) return 100;
  if (n.includes(q)) return 80;
  const tokens = q.split(' ');
  const expanded = tokens.flatMap((t) => DESIGNATION_ALIASES[t] ?? [t]);
  if (expanded.every((t) => d.includes(t))) return 60;
  // Initials, e.g. "mvr" → Masina Venkata Rajesh
  if (q.length >= 2 && !q.includes(' ') && n.split(' ').map((w) => w[0]).join('').includes(q)) return 40;
  // Typo tolerance on name tokens
  const words = n.split(' ');
  if (tokens.every((t) => t.length >= 4 && words.some((w) => editDistance(w, t, t.length > 6 ? 2 : 1) <= (t.length > 6 ? 2 : 1)))) return 30;
  return 0;
}

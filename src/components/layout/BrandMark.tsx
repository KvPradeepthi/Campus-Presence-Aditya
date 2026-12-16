import { useId } from 'react';

/**
 * Campus Presence crest: a hunter-green tile framed by a fine antique-brass rule, holding an
 * ivory location pin whose centre is a brass "presence" dot, with a brass laurel arc beneath.
 * `light` strengthens the outer edge so the mark still reads on dark surfaces.
 */
export function BrandMark({ size = 36, light = false, className }: { size?: number; light?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={`bg${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2E6A50" />
          <stop offset="0.55" stopColor="#1F4D3A" />
          <stop offset="1" stopColor="#12291F" />
        </linearGradient>
        <linearGradient id={`br${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#E9D49A" />
          <stop offset="0.5" stopColor="#B8914A" />
          <stop offset="1" stopColor="#8A6A2E" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#bg${id})`} />
      <rect x="2.5" y="2.5" width="59" height="59" rx="14.5" fill="none" stroke="#FFFDF8" strokeOpacity={light ? 0.45 : 0.18} />
      <rect x="6.5" y="6.5" width="51" height="51" rx="11" fill="none" stroke={`url(#br${id})`} strokeWidth="1.1" />
      <path d="M32 13c-7.6 0-13.7 6-13.7 13.4 0 9.4 10.9 19.6 12.8 21.2a1.4 1.4 0 0 0 1.8 0c1.9-1.6 12.8-11.8 12.8-21.2C45.7 19 39.6 13 32 13Z" fill="#FFFDF8" />
      <circle cx="32" cy="26.4" r="5.2" fill={`url(#br${id})`} />
      <path d="M22.5 51.5c6 2.4 13 2.4 19 0" fill="none" stroke={`url(#br${id})`} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

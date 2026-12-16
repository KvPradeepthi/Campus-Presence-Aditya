import { useState, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/**
 * Responsive campus photography. Serves WebP at the closest size from a
 * fixed set (never asks the browser to stretch a small file), shows a blurred placeholder
 * while loading and fades the real photo in.
 */
const SOURCES = {
  aerial: { widths: [640, 1024, 1448], ratio: 1448 / 1086, alt: 'Aerial view of the Aditya University campus',
    lqip: 'data:image/webp;base64,UklGRnIAAABXRUJQVlA4IGYAAABwBACdASoYABIAPtFYpEuoJSOhsAgBABoJQBXDhFJ77TORzlRKkLZRqqOW6AD+i2t/bdInRF0cKlf8BHf4t2ct2Xyc4qnjHka8Mn6QMyf7EvWZxGhjEu3F1cuxOk2/vRyrqxAmMAA=' },
  gate: { widths: [640, 1024, 1448], ratio: 1448 / 1086, alt: 'Aditya University main gate',
    lqip: 'data:image/webp;base64,UklGRnYAAABXRUJQVlA4IGoAAAAwBQCdASoYABIAPsFIn0unpCKht/qoAPAYCUAYA2uQNIujNKgndyaVhNUuPp35KJfTAAD+5fClBwVgkvq9XEbLQ1RKqfZhsPicH4WYxG+MfYpKwbrMGCjoPPBk8fhUAuIKgbCD+WQssgAA' },
} as const;

export type CampusPhoto = keyof typeof SOURCES;

export function CampusImage({ photo, sizes, className, imgClassName, priority = false, alt, style }: {
  photo: CampusPhoto; sizes: string; className?: string; imgClassName?: string; priority?: boolean; alt?: string; style?: CSSProperties;
}) {
  const src = SOURCES[photo];
  const [loaded, setLoaded] = useState(false);
  const set = (ext: string) => src.widths.map((w) => `/images/${photo}-${w}.${ext} ${w}w`).join(', ');
  const largest = src.widths[src.widths.length - 1];
  return (
    <picture className={cn('block overflow-hidden bg-subtle bg-cover bg-center', className)} style={{ backgroundImage: `url(${src.lqip})`, ...style }}>
      <img src={`/images/${photo}-${largest}.webp`} srcSet={set('webp')} sizes={sizes} alt={alt ?? src.alt} width={largest} height={Math.round(largest / src.ratio)}
        loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : 'auto'} decoding="async" onLoad={() => setLoaded(true)}
        ref={(el) => { if (el?.complete && el.naturalWidth) setLoaded(true); }}
        className={cn('h-full w-full object-cover transition-[opacity,filter] duration-500 ease-[var(--ease-apple)]', loaded ? 'opacity-100 blur-0' : 'opacity-0 blur-md', imgClassName)} />
    </picture>
  );
}

import type { DownloadPlatform } from '@/lib/download-platform';

export type PlatformAccent = {
  // Icon tile: tinted surface with the accent as the icon color.
  tile: string;
  // Card shell: tinted border and a faint corner wash, stronger on hover.
  card: string;
  // Hero shell: the same tint, scaled for the larger surface.
  hero: string;
  // Badge surface; its label stays `text-foreground` for AA contrast on
  // every accent, and the dot carries the color.
  badge: string;
  dot: string;
};

// Tailwind only ships classes it can find verbatim, so every accent is spelled
// out in full. Hues are design-system `dynamic-*` tokens, which already flip
// between the light and dark palettes; text-sized accents are limited to
// non-text glyphs (icons, dots) so light-mode greens and oranges never carry
// body copy.
export const PLATFORM_ACCENTS: Record<DownloadPlatform, PlatformAccent> = {
  ios: {
    tile: 'bg-dynamic-blue/10 text-dynamic-blue ring-1 ring-dynamic-blue/20',
    card: 'border-dynamic-blue/20 from-dynamic-blue/8 hover:border-dynamic-blue/40 hover:from-dynamic-blue/14',
    hero: 'border-dynamic-blue/25 from-dynamic-blue/10',
    badge: 'border-dynamic-blue/30 bg-dynamic-blue/10',
    dot: 'bg-dynamic-blue',
  },
  android: {
    tile: 'bg-dynamic-green/10 text-dynamic-green ring-1 ring-dynamic-green/20',
    card: 'border-dynamic-green/20 from-dynamic-green/8 hover:border-dynamic-green/40 hover:from-dynamic-green/14',
    hero: 'border-dynamic-green/25 from-dynamic-green/10',
    badge: 'border-dynamic-green/30 bg-dynamic-green/10',
    dot: 'bg-dynamic-green',
  },
  macos: {
    tile: 'bg-dynamic-purple/10 text-dynamic-purple ring-1 ring-dynamic-purple/20',
    card: 'border-dynamic-purple/20 from-dynamic-purple/8 hover:border-dynamic-purple/40 hover:from-dynamic-purple/14',
    hero: 'border-dynamic-purple/25 from-dynamic-purple/10',
    badge: 'border-dynamic-purple/30 bg-dynamic-purple/10',
    dot: 'bg-dynamic-purple',
  },
  windows: {
    tile: 'bg-dynamic-sky/10 text-dynamic-sky ring-1 ring-dynamic-sky/20',
    card: 'border-dynamic-sky/20 from-dynamic-sky/8 hover:border-dynamic-sky/40 hover:from-dynamic-sky/14',
    hero: 'border-dynamic-sky/25 from-dynamic-sky/10',
    badge: 'border-dynamic-sky/30 bg-dynamic-sky/10',
    dot: 'bg-dynamic-sky',
  },
  linux: {
    tile: 'bg-dynamic-orange/10 text-dynamic-orange ring-1 ring-dynamic-orange/20',
    card: 'border-dynamic-orange/20 from-dynamic-orange/8 hover:border-dynamic-orange/40 hover:from-dynamic-orange/14',
    hero: 'border-dynamic-orange/25 from-dynamic-orange/10',
    badge: 'border-dynamic-orange/30 bg-dynamic-orange/10',
    dot: 'bg-dynamic-orange',
  },
  web: {
    tile: 'bg-dynamic-pink/10 text-dynamic-pink ring-1 ring-dynamic-pink/20',
    card: 'border-dynamic-pink/20 from-dynamic-pink/8 hover:border-dynamic-pink/40 hover:from-dynamic-pink/14',
    hero: 'border-dynamic-pink/25 from-dynamic-pink/10',
    badge: 'border-dynamic-pink/30 bg-dynamic-pink/10',
    dot: 'bg-dynamic-pink',
  },
};

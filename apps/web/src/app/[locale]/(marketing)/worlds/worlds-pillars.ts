import {
  FlaskConical,
  type LucideIcon,
  MapIcon,
  Network,
  PenTool,
} from '@tuturuuu/icons/lucide';

export type WorldsPillarId = 'explore' | 'mind' | 'labs' | 'studio';

export type WorldsPillar = {
  id: WorldsPillarId;
  icon: LucideIcon;
  /** Icon tile classes; the hue is the section's `dynamic-*` accent. */
  tile: string;
};

// Tailwind only emits classes it finds verbatim, so each accent is spelled
// out in full rather than built from the hue name.
export const WORLDS_PILLARS = {
  explore: {
    id: 'explore',
    icon: MapIcon,
    tile: 'bg-dynamic-blue/10 text-dynamic-blue ring-1 ring-dynamic-blue/20',
  },
  mind: {
    id: 'mind',
    icon: Network,
    tile: 'bg-dynamic-purple/10 text-dynamic-purple ring-1 ring-dynamic-purple/20',
  },
  labs: {
    id: 'labs',
    icon: FlaskConical,
    tile: 'bg-dynamic-green/10 text-dynamic-green ring-1 ring-dynamic-green/20',
  },
  studio: {
    id: 'studio',
    icon: PenTool,
    tile: 'bg-dynamic-orange/10 text-dynamic-orange ring-1 ring-dynamic-orange/20',
  },
} as const satisfies Record<WorldsPillarId, WorldsPillar>;

/** Off-apex host pattern for published worlds. */
export const WORLDS_PUBLISHED_HOST = '*.worlds.tuturuuu.com';

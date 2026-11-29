import {
  Bot,
  Sparkles,
  Video,
  Wand2,
  Waypoints,
  Zap,
} from '@tuturuuu/icons/lucide';
import type { ProductPageConfig } from '../product-page-primitives';

export const aiProductPageConfig: ProductPageConfig = {
  slug: 'ai',
  accent: 'purple',
  icon: Sparkles,
  primaryHref: '/onboarding',
  features: [
    { key: 'mira', icon: Bot, href: '/mira' },
    { key: 'aurora', icon: Waypoints },
    { key: 'nova', icon: Wand2 },
    { key: 'crystal', icon: Video },
    { key: 'everywhere', icon: Zap },
  ],
  useCases: [
    { key: 'planning', itemCount: 4 },
    { key: 'inbox', itemCount: 4 },
    { key: 'knowledge', itemCount: 4 },
  ],
};

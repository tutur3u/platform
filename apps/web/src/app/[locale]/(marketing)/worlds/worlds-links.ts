import { isAppMounted, joinAppUrl } from '@tuturuuu/utils/app-mounts';
import {
  getWorldsAppOrigin,
  getWorldsExploreUrl,
  getWorldsLabsUrl,
} from '@/lib/worlds-app-url';

export type WorldsPillarLinks = {
  explore: string;
  mind: string | null;
  labs: string | null;
  studio: string | null;
};

function withLanguage(url: string, locale: string): string {
  const target = new URL(url);
  target.searchParams.set('lang', locale);
  return target.toString();
}

/**
 * Entry links for each Worlds section.
 *
 * Until Worlds mounts at `tuturuuu.com/worlds`, its subdomain serves only the
 * hall viewer at its root, so Explore links there and the other sections have
 * no link to offer.
 */
export function getWorldsPillarLinks(locale: string): WorldsPillarLinks {
  if (!isAppMounted('worlds')) {
    return {
      explore: withLanguage(getWorldsAppOrigin(), locale),
      mind: null,
      labs: null,
      studio: null,
    };
  }

  const origin = getWorldsAppOrigin();
  return {
    explore: withLanguage(getWorldsExploreUrl(), locale),
    mind: withLanguage(joinAppUrl(origin, '/mind'), locale),
    labs: withLanguage(getWorldsLabsUrl(), locale),
    studio: withLanguage(joinAppUrl(origin, '/studio'), locale),
  };
}

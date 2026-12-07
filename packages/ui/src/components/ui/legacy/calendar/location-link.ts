import {
  MEET_BASE_PATH,
  MEET_CANONICAL_ORIGIN,
  MEET_LEGACY_ORIGIN,
} from '@tuturuuu/utils/meet-url';

/**
 * Where an event location leads:
 * - meet: a Tuturuuu Meet URL (room link or meeting page), opened as is;
 * - link: any other http(s) URL, opened as is;
 * - maps: a plain address, searched on Google Maps.
 */
export type LocationLink = {
  kind: 'meet' | 'link' | 'maps';
  href: string;
  labelKey: 'open_in_meet' | 'open_link' | 'open_in_maps';
};

const SCHEME = /^[a-z][a-z\d+.-]*:/iu;
const MAX_LOCATION_LENGTH = 2048;

// A room (`/r/<code>`), public event (`/e/<slug>`) or workspace meeting page
// (`/<ws>/meetings/<id>`), with an optional locale prefix. Segments are plain
// identifiers, so encoded or dotted look-alikes never qualify.
const SEGMENT = '[A-Za-z0-9_-]{1,128}';
const MEET_PAGE_PATH = new RegExp(
  `^(?:/(?:en|vi))?/(?:r/${SEGMENT}|e/${SEGMENT}|${SEGMENT}/meetings/${SEGMENT})/?$`,
  'u'
);

/**
 * Tuturuuu Meet room, event and meeting pages, over https on the production
 * Meet origins only. Development hosts are never treated as Meet, so a stored
 * location can't route a click to a local service.
 */
function isMeetUrl(url: URL) {
  // Both origins are https, so comparing origins also rejects http.
  if (url.origin === MEET_LEGACY_ORIGIN)
    return MEET_PAGE_PATH.test(url.pathname);
  if (
    url.origin === MEET_CANONICAL_ORIGIN &&
    url.pathname.startsWith(`${MEET_BASE_PATH}/`)
  )
    return MEET_PAGE_PATH.test(url.pathname.slice(MEET_BASE_PATH.length));
  return false;
}

/**
 * The link for an event location, or null when there is none. A value with
 * any scheme other than http(s) (javascript:, data:, mailto: …) never becomes
 * a link, and URLs carrying credentials are refused.
 */
export function locationLink(
  location: string | null | undefined
): LocationLink | null {
  const value = location?.trim() ?? '';
  if (!value || value.length > MAX_LOCATION_LENGTH) return null;
  if (SCHEME.test(value) && !/\s/u.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return isMeetUrl(url)
      ? { kind: 'meet', href: url.href, labelKey: 'open_in_meet' }
      : { kind: 'link', href: url.href, labelKey: 'open_link' };
  }
  return {
    kind: 'maps',
    href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`,
    labelKey: 'open_in_maps',
  };
}

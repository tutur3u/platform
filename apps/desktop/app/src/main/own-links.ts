import { isHome, placeOf } from './app-place.ts';
import { APP_ORIGIN } from './config.ts';

/** What says where a link was, and nothing about what it should open. */
const ABOUT_THE_LINK = /^(?:source|ref|utm_[a-z0-9_]+)$/;

/** An address of our website that names a first page, and nothing on it. */
function firstPageAt(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || url.origin !== APP_ORIGIN) return null;
  if (url.username || url.password || url.hash) return null;
  if (![...url.searchParams.keys()].every((key) => ABOUT_THE_LINK.test(key)))
    return null;
  return url.pathname.replace(/^\/(?:en|vi)(?=\/)/, '').replace(/\/$/, '');
}

/**
 * The website's own page of Mira, also by its old name Rewise. The chat of the
 * app takes its place. An address below it, or with anything more in it, may
 * mean one older chat: those are only on the website, so it stays there.
 */
export function isMiraLink(raw: string): boolean {
  const path = firstPageAt(raw);
  return path === '/mira' || path === '/rewise';
}

/**
 * Whether a page that goes from here to there comes to a Home. Not on the way
 * of a sign-in, nor where the person sees that Home of the website already.
 */
export function comesHome(from: string, to: string): boolean {
  const here = placeOf(from);
  if (!here || isMiraLink(from) || isMiraLink(to)) return false;
  if (firstPageAt(to) === null || !isHome(to)) return false;
  return !isHome(from) || here.workspace !== placeOf(to)?.workspace;
}

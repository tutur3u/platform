import { type AppId, isAppId } from './list.ts';

/**
 * Apps whose pages share no document with another app, and reach only the
 * entries of their own. The page and the main process both read this list.
 */
export const APART_APPS = [
  'calendar',
  'docs',
  'sheets',
  'slides',
  'whiteboards',
  'cms',
  'forms',
  'notes',
  'contacts',
  'worlds',
  'habits',
  'vision',
  'track',
  'tasks',
  'lms',
  'storefront',
] as const satisfies readonly AppId[];
export type ApartApp = (typeof APART_APPS)[number];

/** Apps whose pages share one document. A new one needs a security review. */
export const SHARED_APPS = [
  'tools',
  'chat',
] as const satisfies readonly AppId[];

/** What an address names: an app, one of the frame's own places or neither. */
export type Named =
  | AppId
  | 'home'
  | 'apps'
  | 'settings'
  | 'search'
  | 'notifications'
  | 'team'
  | '';

/**
 * Read from what stands behind `#`. Null if it is no place of ours, or if it is
 * written in another way than the app writes it.
 */
export function appIn(address: string): Named | null {
  const [, behind = ''] = address.split('#', 2);
  const [place = ''] = behind.split('?', 1);
  if (place === '' || place === '/') return '';
  const [, first] = /^\/([a-z]+)(?:\/|$)/.exec(place) ?? [];
  return first === 'home' ||
    first === 'apps' ||
    first === 'settings' ||
    first === 'search' ||
    first === 'notifications' ||
    first === 'team' ||
    isAppId(first)
    ? first
    : null;
}

export const isApartApp = (app: unknown): app is ApartApp =>
  (APART_APPS as readonly unknown[]).includes(app);

const TOGETHER: readonly unknown[] = ['', 'apps', 'settings', ...SHARED_APPS];
/** Nobody has to think of a new app: what is in neither list stays alone. */
export const isApart = (app: Named | null): boolean => !TOGETHER.includes(app);

/** Whether somebody has decided how the page of this app is kept apart. */
export const isListed = (app: unknown): boolean =>
  isApartApp(app) || (SHARED_APPS as readonly unknown[]).includes(app);

/** Whether going from one to the other takes a new document. */
export const needsNewDocument = (
  from: Named | null,
  to: Named | null
): boolean => from !== to && (isApart(from) || isApart(to));

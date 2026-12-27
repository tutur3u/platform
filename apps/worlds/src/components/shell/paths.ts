import type { WorldsLocale } from '../../i18n/messages.ts';
import { WORLDS_BASE_PATH, WORLDS_LOGIN_PATH } from '../../mount.ts';

export { WORLDS_BASE_PATH, WORLDS_LOGIN_PATH };
export const WORLDS_WEB_HOME_PATH = '/';

export const WORLDS_SECTIONS = [
  { id: 'hub', href: WORLDS_BASE_PATH },
  { id: 'explore', href: `${WORLDS_BASE_PATH}/explore` },
  { id: 'mind', href: `${WORLDS_BASE_PATH}/mind` },
  { id: 'labs', href: `${WORLDS_BASE_PATH}/labs` },
  { id: 'studio', href: `${WORLDS_BASE_PATH}/studio` },
] as const;

export type WorldsSectionId = (typeof WORLDS_SECTIONS)[number]['id'];

export function worldsSectionHref(id: WorldsSectionId): string {
  return WORLDS_SECTIONS.find((section) => section.id === id)?.href ?? '/';
}

/** Adds the `lang` search parameter that Worlds routes read the locale from. */
export function withWorldsLocale(href: string, locale: WorldsLocale): string {
  // A fragment such as the skip link target is not part of the query.
  const [address = ''] = href.split('#', 1);
  const [path, query = ''] = address.split('?');
  const params = new URLSearchParams(query);
  params.set('lang', locale);
  return `${path}?${params.toString()}`;
}

/** Resolves the active section for a pathname; anything else is the hub. */
export function worldsSectionForPath(pathname: string): WorldsSectionId {
  const path = pathname.replace(/\/+$/, '') || '/';
  const match = WORLDS_SECTIONS.find(
    (section) =>
      section.id !== 'hub' &&
      (path === section.href || path.startsWith(`${section.href}/`))
  );
  return match?.id ?? 'hub';
}

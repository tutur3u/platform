import { APP_ORIGIN, MEET_ORIGIN } from './config.ts';
import { isMeetPage } from './permissions.ts';

const ROOM_CODE = /^[a-z0-9]{9}-?[a-z0-9]{9}-?[a-z0-9]{8}$/i;
const ROOM_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Rebuild only the current call link, never a redirect or a sign-in URL. */
export function meetCallLink(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || url.protocol !== 'https:')
    return null;
  const path = url.pathname;
  const route =
    url.origin === MEET_ORIGIN
      ? /^\/(?:en\/|vi\/)?r\/([^/]+)\/?$/
      : url.origin === APP_ORIGIN
        ? /^\/(?:meet\/(?:en\/|vi\/)?|(?:en|vi)\/meet\/)r\/([^/]+)\/?$/
        : null;
  const code = route?.exec(path)?.[1];
  if (!code || !(ROOM_CODE.test(code) || ROOM_ID.test(code))) return null;
  return url.origin + path.replace(/\/$/, '');
}

/** Only a recognized room gets an action. Other Meet pages get an explanation. */
export function shareNotice(page: string, request: string) {
  if (!isMeetPage(page) || !isMeetPage(request)) return null;
  if (new URL(page).origin !== new URL(request).origin) return null;
  const link = meetCallLink(page);
  return { link: link && link === meetCallLink(request) ? link : null };
}

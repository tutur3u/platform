import { LOCALE_COOKIE_NAME } from '../../constants/common';
import type { AnswerLocale } from './option-values';

const LOCALE_COOKIE = new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE_NAME}=(\\w+)`);

/** The language of a request to a route that has no locale of its own. */
export function resolveAnswerLocale(headers: Headers): AnswerLocale {
  const chosen = LOCALE_COOKIE.exec(headers.get('cookie') ?? '')?.[1];
  const preferred = headers.get('accept-language') ?? '';
  return (chosen ?? preferred).toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

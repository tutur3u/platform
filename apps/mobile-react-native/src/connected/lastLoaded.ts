import { formatMessage, getMessages, type Locale } from '../l10n';

/** Says how old something is that could not be brought up to date. */
export function lastLoaded(
  at: number | null,
  locale: Locale,
  now = new Date()
): string | null {
  if (at === null) return null;
  const date = new Date(at);
  const time = new Intl.DateTimeFormat(locale, {
    ...(date.toDateString() !== now.toDateString() && { dateStyle: 'medium' }),
    timeStyle: 'short',
  }).format(date);
  return formatMessage(
    getMessages(locale).connectedLastLoaded,
    { time },
    locale
  );
}

/** `problem`, followed by how old the content below it is. */
export const withLastLoaded = (
  problem: string,
  at: number | null,
  locale: Locale
) => [problem, lastLoaded(at, locale)].filter(Boolean).join(' ');

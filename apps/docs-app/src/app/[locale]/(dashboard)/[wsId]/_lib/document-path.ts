import { supportedLocales } from '@/i18n/routing';

/**
 * Whether an app path opens one document (`/<ws>/<docId>`) rather than a
 * workspace's document list (`/<ws>`). A leading locale segment is ignored.
 */
export function isDocumentPath(pathname: string): boolean {
  const segments = pathname.split('/').filter(Boolean);
  if (
    supportedLocales.includes(segments[0] as (typeof supportedLocales)[number])
  )
    segments.shift();
  return segments.length >= 2;
}

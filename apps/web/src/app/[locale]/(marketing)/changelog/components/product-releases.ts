import shipped from '@/data/product-releases.json';

/**
 * The product releases a visitor can install, for the changelog.
 *
 * The list ships with the website (see
 * scripts/app-version/update-release-lists.mjs), so a visit never waits for
 * GitHub. Only apps that people download are listed. Package releases stay on
 * GitHub, because their notes are commit titles.
 */

interface Release {
  version: string;
  publishedAt: string;
}

export interface ProductReleaseList {
  desktop: Release | null;
  lumen: (Release & { notes: { en: string[]; vi: string[] } })[];
}

/** The apps a visitor can choose, as `?app=` names them. */
export type ReleaseApp = 'tuturuuu' | 'lumen';

export interface ProductRelease extends Release {
  app: ReleaseApp;
  product: 'desktop' | 'lumen';
  /** Empty when nobody has written notes for customers. */
  notes: string[];
  /** Where people read how to update and go back, if we link to it. */
  notesUrl?: string;
}

/** The first Lumen version whose full notes the changelog links to. */
const FIRST_LINKED_NOTES = '0.6.5';

function lumenNotesUrl(version: string) {
  const linked =
    version.localeCompare(FIRST_LINKED_NOTES, 'en', { numeric: true }) >= 0;
  return linked
    ? `https://github.com/tutur3u/platform/releases/tag/lumen-v${version}`
    : undefined;
}

/** Every listed release in the visitor's language, newest first. */
export function getProductReleases(
  locale: string,
  { desktop, lumen }: ProductReleaseList = shipped
): ProductRelease[] {
  const language = locale === 'vi' ? 'vi' : 'en';
  return [
    ...lumen.map(({ notes, version, publishedAt }) => ({
      app: 'lumen' as const,
      product: 'lumen' as const,
      version,
      publishedAt,
      notes: notes[language],
      notesUrl: lumenNotesUrl(version),
    })),
    ...(desktop
      ? [
          {
            ...desktop,
            app: 'tuturuuu' as const,
            product: 'desktop' as const,
            notes: [],
          },
        ]
      : []),
  ].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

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

/** A titled list, for what a version adds. */
interface AppSection {
  title: string;
  items: string[];
}

/** What a new app is and what to know first, written for customers. */
interface AppText {
  intro: string;
  notes: string[];
  sections?: AppSection[];
  beforeInstall: string[];
  runsOn: string;
}

export interface ProductReleaseList {
  desktop: Release | null;
  /**
   * An entry with a date is always listed. One without a date stays hidden
   * until `latest.json` names that version with a date.
   */
  mac: {
    version: string;
    publishedAt: string | null;
    text: { en: AppText; vi: AppText };
  }[];
  lumen: (Release & { notes: { en: string[]; vi: string[] } })[];
}

/** The newest Mac release from `latest.json`, if one is public now. */
export interface LiveMacRelease {
  version: string;
  publishedAt?: string;
}

/** The apps a visitor can choose, as `?app=` names them. */
export type ReleaseApp = 'tuturuuu' | 'lumen';

export interface ProductRelease extends Release {
  app: ReleaseApp;
  product: 'desktop' | 'lumen' | 'mac';
  intro?: string;
  /** Empty when nobody has written notes for customers. */
  notes: string[];
  sections?: AppSection[];
  beforeInstall?: string[];
  runsOn?: string;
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

/**
 * Every listed release in the visitor's language, newest first. The desktop
 * app that `mac` replaces stays below it, also when it gets a later version.
 */
export function getProductReleases(
  locale: string,
  { desktop, lumen, mac }: ProductReleaseList = shipped,
  liveMac: LiveMacRelease | null = null
): ProductRelease[] {
  const language = locale === 'vi' ? 'vi' : 'en';
  const macReleases = mac.flatMap(({ version, publishedAt, text }) => {
    const date =
      publishedAt ??
      (liveMac?.version === version ? liveMac.publishedAt : undefined);
    return date && Number.isFinite(Date.parse(date))
      ? [
          {
            app: 'tuturuuu' as const,
            product: 'mac' as const,
            version,
            publishedAt: date,
            ...text[language],
          },
        ]
      : [];
  });
  const oldestMac = macReleases.length
    ? Math.min(...macReleases.map((item) => Date.parse(item.publishedAt)))
    : Number.POSITIVE_INFINITY;
  const position = ({ product, publishedAt }: ProductRelease) =>
    product === 'desktop'
      ? Math.min(Date.parse(publishedAt), oldestMac)
      : Date.parse(publishedAt);
  return [
    ...macReleases,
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
  ].sort((a, b) => position(b) - position(a));
}

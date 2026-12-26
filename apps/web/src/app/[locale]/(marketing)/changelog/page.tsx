import { ArrowRight, Megaphone } from '@tuturuuu/icons/lucide';
import { createClient } from '@tuturuuu/supabase/next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { SectionEyebrow } from '@/components/landing/shared/section-shell';
import { ActionLink } from '@/components/marketing/action-link';
import { PageHero } from '@/components/marketing/page-hero';
import { createLocalizedMarketingMetadata } from '@/lib/seo/marketing-metadata';
import { getNewDesktop } from '../download/new-desktop.server';
import { AppFilter } from './components/app-filter';
import {
  type CategoryLabels,
  type ChangelogEntry,
  categoryKeys,
  groupByMonth,
} from './components/changelog-data';
import {
  type ChangelogCopy,
  LatestRelease,
  ReleaseTimeline,
} from './components/changelog-sections';
import { getProductReleases } from './components/product-releases';
import {
  type ProductReleasesCopy,
  ProductReleasesSection,
} from './components/product-releases-section';

export const generateMetadata = createLocalizedMarketingMetadata({
  namespace: 'marketingSeo.changelog',
  pathname: '/changelog',
});

/**
 * The changelog: written product updates, then the newest versions of the apps
 * people install.
 *
 * The written entries come from the infrastructure CMS. The versions come from
 * a list that ships with the website, so no visit calls GitHub. A prepared Mac
 * entry without a date stays hidden until the newest-Mac feed names it with
 * its release date. A part without content is left out, because an empty box
 * tells a visitor nothing.
 *
 * `?app=lumen` shows one app. Written updates are about Tuturuuu, so they
 * belong to `?app=tuturuuu`. An app without a release shows everything.
 */
export default async function ChangelogPage({
  searchParams,
}: {
  searchParams: Promise<{ app?: string | string[] }>;
}) {
  const t = await getTranslations('changelog-page');
  const locale = await getLocale();
  const liveMac = await readLiveMac();
  const allReleases = getProductReleases(locale, undefined, liveMac);
  const { app: wanted } = await searchParams;
  const active = allReleases.find(({ app }) => app === wanted)?.app ?? null;
  const entries = active === 'lumen' ? [] : await getChangelogs();
  const releases = allReleases.filter(
    ({ app }) => active === null || app === active
  );
  const filters = [
    { id: null, name: t('all_apps') },
    { id: 'tuturuuu' as const, name: 'Tuturuuu' },
    { id: 'lumen' as const, name: t('lumen_name') },
  ].filter(
    ({ id }) => id === null || allReleases.some(({ app }) => app === id)
  );

  const categoryLabels: CategoryLabels = Object.fromEntries(
    categoryKeys.map((key) => [key, t(`categories.${key}`)])
  );

  const copy: ChangelogCopy = {
    categoryLabels,
    locale,
    readMore: t('read_more'),
    update: t('update'),
    updates: t('updates'),
  };

  const [latest, ...earlier] = entries;
  const earlierMonths = groupByMonth(earlier, locale);

  const hasMacApp = allReleases.some(({ product }) => product === 'mac');
  const releasesCopy: ProductReleasesCopy = {
    beforeInstall: t('before_install'),
    description: t('releases_description'),
    download: t('download'),
    eyebrow: t('releases_eyebrow'),
    fullNotes: t('full_notes'),
    locale,
    more: (count: number) => t('more_changes', { count }),
    products: {
      desktop: {
        name: t('desktop_name'),
        summary: t(hasMacApp ? 'desktop_summary_previous' : 'desktop_summary'),
      },
      lumen: { name: t('lumen_name') },
      mac: { name: t('mac_name') },
    },
    runsOn: t('runs_on'),
    title: t('releases_title'),
  };

  return (
    <main className="relative w-full overflow-x-hidden">
      <PageHero
        accent="purple"
        actions={
          <>
            {releases.length > 0 ? (
              <ActionLink href="#releases">
                {t('browse_releases')}
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
              </ActionLink>
            ) : null}
            <ActionLink href="/download" variant="ghost">
              {t('download_apps')}
            </ActionLink>
          </>
        }
        description={t('hero_description')}
        eyebrow={t('badge')}
        eyebrowIcon={Megaphone}
        highlight="Tuturuuu"
        title={t('hero_title')}
      />

      {filters.length > 2 ? (
        <AppFilter active={active} apps={filters} label={t('filter_label')} />
      ) : null}

      {latest ? (
        <LatestRelease
          copy={copy}
          entry={latest}
          eyebrow={t('latest_release')}
        />
      ) : null}

      <ReleaseTimeline
        copy={copy}
        eyebrow={t('earlier_releases')}
        groups={earlierMonths}
      />

      <ProductReleasesSection copy={releasesCopy} releases={releases} />

      <section className="relative px-4 pb-24 sm:px-6 lg:px-8">
        <div className="relative mx-auto w-full max-w-6xl overflow-hidden rounded-3xl border border-foreground/10 bg-gradient-to-b from-foreground/[0.045] to-transparent px-6 py-14 text-center sm:px-10">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-24 top-0 h-px bg-gradient-to-r from-transparent via-dynamic-purple/50 to-transparent"
          />

          <div className="flex justify-center">
            <SectionEyebrow>{t('badge')}</SectionEyebrow>
          </div>

          <h2 className="mt-6 text-balance font-display font-semibold text-3xl tracking-[-0.03em] sm:text-4xl">
            {t('cta_title')}
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-balance text-foreground/55 leading-relaxed">
            {t('cta_description')}
          </p>

          <div className="mt-8 flex justify-center">
            <ActionLink external href="https://github.com/tutur3u/platform">
              {t('cta_button')}
              <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
            </ActionLink>
          </div>
        </div>
      </section>
    </main>
  );
}

async function getChangelogs(): Promise<ChangelogEntry[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('changelog_entries')
    .select(
      'id, title, slug, summary, category, version, cover_image_url, published_at'
    )
    .eq('is_published', true)
    .not('published_at', 'is', null)
    .order('published_at', { ascending: false });

  if (error) {
    console.error('Error fetching changelogs:', error);
    return [];
  }

  return data || [];
}

async function readLiveMac() {
  try {
    return await getNewDesktop('macos');
  } catch (error) {
    console.error('Error reading newest Mac release:', error);
    return null;
  }
}

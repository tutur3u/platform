import { ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { getLocale, getTranslations } from 'next-intl/server';
import { HeroAtmosphere } from '@/components/landing/shared/atmosphere';
import { createLocalizedMarketingMetadata } from '@/lib/seo/marketing-metadata';
import { WorldsCapabilityGrid } from './worlds-capability-grid';
import { getWorldsPillarLinks } from './worlds-links';

export const generateMetadata = createLocalizedMarketingMetadata({
  namespace: 'worlds_marketing',
  pathname: '/worlds',
});

export default async function WorldsPage() {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations('worlds_marketing'),
  ]);
  const links = getWorldsPillarLinks(locale);

  return (
    <main className="relative isolate w-full">
      <HeroAtmosphere />
      <div className="relative mx-auto w-full max-w-5xl px-4 py-12 sm:px-8 lg:py-20">
        <h1 className="text-balance font-display font-semibold text-4xl tracking-tight sm:text-5xl">
          {t('title')}
        </h1>
        <p className="mt-3 max-w-xl text-pretty text-muted-foreground">
          {t('description')}
        </p>
        {links.explore ? (
          <Button asChild size="lg" className="mt-6">
            <a href={links.explore}>
              {t('explore.open')}
              <ArrowUpRight aria-hidden="true" />
            </a>
          </Button>
        ) : null}
        <WorldsCapabilityGrid links={links} />
      </div>
    </main>
  );
}

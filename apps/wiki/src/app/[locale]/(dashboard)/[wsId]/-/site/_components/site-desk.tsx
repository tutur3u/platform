'use client';

import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Globe } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { buildSiteOverview, type SiteOverview } from '@/lib/site/site-model';
import { loadSite, siteKeys } from './site-actions';
import { SiteNewPageDialog } from './site-new-page-dialog';
import { SitePageList } from './site-page-list';

export function SiteDesk({
  wsId,
  ws,
  initialSite,
}: {
  wsId: string;
  ws: string;
  initialSite: SiteOverview;
}) {
  const t = useTranslations('wiki.site');
  const site = useQuery({
    queryKey: siteKeys.site(wsId),
    queryFn: () => loadSite(wsId).then(buildSiteOverview),
    initialData: initialSite,
  });
  const sections = site.data.sections;
  const [activeId, setActiveId] = useState(sections[0]?.id ?? null);
  const active =
    sections.find((section) => section.id === activeId) ?? sections[0];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="font-semibold text-2xl tracking-tight">
          {site.data.name || t('title')}
        </h1>
        {site.data.siteUrl && (
          <Button asChild variant="outline">
            <a href={site.data.siteUrl} rel="noopener" target="_blank">
              <ExternalLink aria-hidden />
              {t('open_site')}
            </a>
          </Button>
        )}
      </header>
      {!active ? (
        <Empty
          dashed
          description={t('empty_description')}
          icon={Globe}
          title={t('empty_title')}
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
          <nav aria-label={t('sections')}>
            <ul className="flex gap-1 overflow-x-auto md:flex-col">
              {sections.map((section) => (
                <li key={section.id}>
                  <button
                    aria-current={section.id === active.id ? 'page' : undefined}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted',
                      section.id === active.id && 'bg-muted font-medium'
                    )}
                    onClick={() => setActiveId(section.id)}
                    type="button"
                  >
                    <span className="truncate">{section.title}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {section.pages.length}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <section aria-labelledby="site-section-heading" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2
                className="font-semibold text-base tracking-tight"
                id="site-section-heading"
              >
                {active.title}
              </h2>
              <SiteNewPageDialog section={active} ws={ws} wsId={wsId} />
            </div>
            <SitePageList section={active} ws={ws} wsId={wsId} />
          </section>
        </div>
      )}
    </div>
  );
}

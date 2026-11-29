'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import type { WikiActivityPage } from '@tuturuuu/internal-api/wiki';
import { FileText } from '@tuturuuu/icons';
import { LoadingRegion, SkeletonLine } from '@tuturuuu/ui/skeleton';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { wikiHref } from '../_lib/routes';

export function WikiPageList({
  heading,
  emptyLabel,
  query,
  ws,
}: {
  heading: string;
  emptyLabel: string;
  query: UseQueryResult<WikiActivityPage[]>;
  ws: string;
}) {
  const t = useTranslations('wiki.home');
  return (
    <section className="space-y-2">
      <h2 className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
        {heading}
      </h2>
      {query.isPending ? (
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        <LoadingRegion className="space-y-2" srLabel={t('loading_pages')}>
          <SkeletonLine />
          <SkeletonLine />
          <SkeletonLine />
        </LoadingRegion>
      ) : query.isError ? (
        <p className="text-destructive text-sm" role="alert">
          {t('pages_error')}
        </p>
      ) : query.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{emptyLabel}</p>
      ) : (
        <ul className="space-y-0.5">
          {query.data.slice(0, 8).map((page) => (
            <li key={`${page.space_slug}/${page.path}`}>
              <Link
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                href={wikiHref(ws).page(page.space_slug, page.path)}
              >
                <FileText
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{page.title}</span>
                <span className="ms-auto shrink-0 text-muted-foreground text-xs">
                  {page.space_slug}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

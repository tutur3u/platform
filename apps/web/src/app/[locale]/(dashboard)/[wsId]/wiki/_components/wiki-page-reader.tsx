import { Link2 } from '@tuturuuu/icons';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@tuturuuu/ui/breadcrumb';
import {
  WikiMarkdown,
  wikiPageHrefFactory,
} from '@tuturuuu/ui/wiki/wiki-markdown';
import { WikiTableOfContents } from '@tuturuuu/ui/wiki/wiki-table-of-contents';
import {
  wikiBreadcrumbs,
  wikiTableOfContents,
} from '@tuturuuu/wiki-core/source';
import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Fragment } from 'react';
import type { WikiSpaceContext } from '../_lib/context';
import { wikiHref } from '../_lib/routes';
import { WikiPageActions } from './wiki-page-actions';

export interface WikiReaderPage {
  id: string;
  path: string;
  title: string;
  body_md: string;
  revision: number;
  updated_at: string;
}

export async function WikiPageReader({
  ctx,
  ws,
  page,
  backlinks,
}: {
  ctx: WikiSpaceContext;
  ws: string;
  page: WikiReaderPage;
  backlinks: { path: string; title: string }[];
}) {
  const t = await getTranslations('wiki.reader');
  const format = await getFormatter();
  const href = wikiHref(ws);
  const crumbs = wikiBreadcrumbs(ctx.pages, page.path).slice(0, -1);
  const headings = wikiTableOfContents(page.body_md);

  return (
    <div className="mx-auto flex w-full max-w-6xl gap-10 px-4 py-6 md:px-8">
      <article className="min-w-0 max-w-3xl flex-1">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href={href.space(ctx.space.slug)}>
                    {ctx.space.title}
                  </Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              {crumbs.map((crumb) => (
                <Fragment key={crumb.id}>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbLink asChild>
                      <Link href={href.page(ctx.space.slug, crumb.path)}>
                        {crumb.title}
                      </Link>
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                </Fragment>
              ))}
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{page.title}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <WikiPageActions
            canEdit={ctx.access.canEdit}
            canManage={ctx.access.canManage}
            canStar={ctx.viewer.workspaceMember || ctx.spaceRole !== null}
            path={page.path}
            space={{
              slug: ctx.space.slug,
              title: ctx.space.title,
              visibility: ctx.space.visibility,
              hasShareLink: Boolean(ctx.space.share_token),
            }}
            ws={ws}
            wsId={ctx.wsId}
          />
        </div>
        <header className="mb-6 space-y-1">
          <h1 className="font-semibold text-3xl tracking-tight">
            {page.title}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t('updated', {
              date: format.dateTime(new Date(page.updated_at), {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
              revision: page.revision,
            })}
          </p>
        </header>
        <WikiTableOfContents
          className="mb-6 min-[1180px]:hidden"
          headings={headings}
          variant="inline"
        />
        {page.body_md.trim() ? (
          <WikiMarkdown
            hrefForPage={wikiPageHrefFactory(href.base, ctx.space.slug)}
            internalPrefixes={[`${href.base}/`]}
            markdown={page.body_md}
            spaceSlug={ctx.space.slug}
          />
        ) : (
          <p className="text-muted-foreground">{t('empty')}</p>
        )}
        {backlinks.length > 0 && (
          <section
            aria-labelledby="wiki-backlinks-heading"
            className="mt-12 space-y-3 border-t pt-6"
          >
            <h2
              className="flex items-center gap-2 font-semibold text-base tracking-tight"
              id="wiki-backlinks-heading"
            >
              <Link2 aria-hidden className="size-4 text-muted-foreground" />
              {t('backlinks')}
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {backlinks.map((link) => (
                <li key={link.path}>
                  <Link
                    className="block truncate rounded-md border px-3 py-2 text-sm hover:bg-accent"
                    href={href.page(ctx.space.slug, link.path)}
                  >
                    {link.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
      {headings.length > 0 && (
        <aside className="hidden w-50 shrink-0 min-[1180px]:block">
          <div className="sticky top-6 max-h-[calc(100dvh-3rem)] overflow-y-auto">
            <WikiTableOfContents headings={headings} />
          </div>
        </aside>
      )}
    </div>
  );
}

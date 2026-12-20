import type { WikiComment } from '@tuturuuu/internal-api/wiki';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@tuturuuu/ui/breadcrumb';
import {
  rewriteWikiMarkdown,
  wikiPageHrefFactory,
} from '@tuturuuu/ui/wiki/wiki-markdown';
import { WikiTableOfContents } from '@tuturuuu/ui/wiki/wiki-table-of-contents';
import {
  wikiAssetPathPrefix,
  wikiBreadcrumbs,
  wikiTableOfContents,
} from '@tuturuuu/wiki-core/source';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Fragment } from 'react';
import { Link, supportedLocales } from '@/i18n/routing';
import type { WikiBacklinkGroup } from '../_lib/backlinks';
import type { WikiSpaceContext } from '../_lib/context';
import { wikiHref, wikiMarkdownInternalPrefixes } from '../_lib/routes';
import { WikiBacklinks } from './wiki-backlinks';
import { WikiMarkdownClient } from './wiki-markdown-client';
import { WikiPageActions } from './wiki-page-actions';
import { WikiPageComments } from './wiki-page-comments';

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
  comments,
}: {
  ctx: WikiSpaceContext;
  ws: string;
  page: WikiReaderPage;
  backlinks: WikiBacklinkGroup[];
  /** Null hides the thread (the viewer is not a workspace or space member). */
  comments: WikiComment[] | null;
}) {
  const t = await getTranslations('wiki.reader');
  const format = await getFormatter();
  const href = wikiHref(ws);
  const contentBase = withAppBase(href.base);
  const crumbs = wikiBreadcrumbs(ctx.pages, page.path).slice(0, -1);
  const headings = wikiTableOfContents(page.body_md);
  const assetPrefix = wikiAssetPathPrefix(ctx.wsId, ctx.space.slug);
  const rewrittenBody = page.body_md.trim()
    ? rewriteWikiMarkdown(
        page.body_md,
        ctx.space.slug,
        wikiPageHrefFactory(contentBase, ctx.space.slug)
      )
    : '';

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
            canStar={true}
            path={page.path}
            space={{
              slug: ctx.space.slug,
              title: ctx.space.title,
              visibility: ctx.space.visibility,
              hasShareLink: ctx.space.has_share_link,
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
        {rewrittenBody ? (
          <WikiMarkdownClient
            internalPrefixes={wikiMarkdownInternalPrefixes(
              contentBase,
              href.base,
              assetPrefix,
              supportedLocales
            )}
            markdown={rewrittenBody}
          />
        ) : (
          <p className="text-muted-foreground">{t('empty')}</p>
        )}
        <WikiBacklinks groups={backlinks} ws={ws} />
        {comments && (
          <WikiPageComments
            canEdit={ctx.access.canEdit}
            canManage={ctx.access.canManage}
            initialComments={comments}
            now={Date.now()}
            target={{
              wsId: ctx.wsId,
              spaceSlug: ctx.space.slug,
              path: page.path,
              wikiBase: contentBase,
              assetPrefix,
            }}
          />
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

import { ChevronLeft, ChevronRight, ExternalLink } from '@tuturuuu/icons';
import { WikiMarkdown } from '@tuturuuu/ui/wiki/wiki-markdown';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { wikiAssetPathPrefix } from '@tuturuuu/wiki-core/source';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getFormatter, getMessages, getTranslations } from 'next-intl/server';
import {
  getClientMessages,
  WIKI_READER_CLIENT_MESSAGE_PATHS,
} from '@/i18n/client-messages';
import {
  EDUFEST_PREP_BASE_PATH,
  EDUFEST_PREP_SPACE_SLUG,
  EDUFEST_PUBLIC_AGENDA_URL,
  type EdufestPrepView,
  edufestPrepHref,
} from '@/lib/workshops/edufest-prep';
import { PrepToc } from './prep-toc';
import { PrepTree } from './prep-tree';

interface Props {
  view: Extract<EdufestPrepView, { state: 'page' | 'not-found' }>;
}

export async function PrepReader({ view }: Props) {
  const [t, format, messages] = await Promise.all([
    getTranslations('workshop-prep'),
    getFormatter(),
    getMessages(),
  ]);
  const page = view.state === 'page' ? view : null;
  const prefix = EDUFEST_PREP_BASE_PATH;
  const assetPrefix = wikiAssetPathPrefix(
    ROOT_WORKSPACE_ID,
    EDUFEST_PREP_SPACE_SLUG
  );

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-24 pb-16 md:px-8">
      <header className="mb-8 flex flex-col gap-3 border-b pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="mb-1 font-medium text-muted-foreground text-sm">
            {t('eyebrow')}
          </p>
          <h1 className="font-semibold text-2xl tracking-tight md:text-3xl">
            {view.spaceTitle}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Link
            href="/internal/edufest-2026"
            className="text-muted-foreground hover:text-foreground"
          >
            {t('readiness_board')}
          </Link>
          <a
            href={EDUFEST_PUBLIC_AGENDA_URL}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            {t('public_agenda')}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
      </header>

      <div className="flex flex-col gap-8 lg:flex-row">
        <aside className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-8rem)] lg:w-60 lg:shrink-0 lg:overflow-y-auto">
          <details
            className="group rounded-lg border p-2 lg:border-0 lg:p-0"
            open
          >
            <summary className="cursor-pointer px-2 py-1 font-medium text-sm lg:hidden">
              {t('pages')}
            </summary>
            <PrepTree
              tree={view.tree}
              activePath={page?.page.path ?? null}
              label={t('pages')}
            />
          </details>
        </aside>

        <main className="min-w-0 flex-1">
          {page ? (
            <article>
              {page.breadcrumbs.length > 1 && (
                <ol className="mb-3 flex flex-wrap items-center gap-1 text-muted-foreground text-sm">
                  {page.breadcrumbs.map((crumb, index) => (
                    <li key={crumb.id} className="flex items-center gap-1">
                      {index > 0 && (
                        <ChevronRight className="size-3.5" aria-hidden />
                      )}
                      <Link
                        href={edufestPrepHref(crumb.path)}
                        className="hover:text-foreground"
                      >
                        {crumb.title}
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
              <h2 className="mb-2 font-semibold text-3xl tracking-tight">
                {page.page.title}
              </h2>
              <p className="mb-8 text-muted-foreground text-xs">
                {t('updated_at', {
                  date: format.dateTime(new Date(page.page.updatedAt), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })}
              </p>
              {page.toc.length > 0 && (
                <div className="mb-8 xl:hidden">
                  <PrepToc toc={page.toc} label={t('on_this_page')} />
                </div>
              )}
              <NextIntlClientProvider
                messages={getClientMessages(
                  messages,
                  WIKI_READER_CLIENT_MESSAGE_PATHS
                )}
              >
                <WikiMarkdown
                  markdown={page.page.body}
                  spaceSlug={EDUFEST_PREP_SPACE_SLUG}
                  internalPrefixes={[prefix, `${assetPrefix}/`]}
                  hrefForPage={({ space, path, fragment }) =>
                    space && space !== EDUFEST_PREP_SPACE_SLUG
                      ? '#'
                      : `${edufestPrepHref(path)}${fragment ? `#wiki-heading-${fragment}` : ''}`
                  }
                />
              </NextIntlClientProvider>
              <nav
                className="mt-12 grid gap-3 border-t pt-6 sm:grid-cols-2"
                aria-label={t('pager')}
              >
                {page.previous ? (
                  <Link
                    href={edufestPrepHref(page.previous.path)}
                    className="rounded-lg border p-3 hover:bg-muted"
                  >
                    <span className="flex items-center gap-1 text-muted-foreground text-xs">
                      <ChevronLeft className="size-3.5" aria-hidden />
                      {t('previous')}
                    </span>
                    <span className="font-medium">{page.previous.title}</span>
                  </Link>
                ) : (
                  <span />
                )}
                {page.next && (
                  <Link
                    href={edufestPrepHref(page.next.path)}
                    className="rounded-lg border p-3 text-right hover:bg-muted"
                  >
                    <span className="flex items-center justify-end gap-1 text-muted-foreground text-xs">
                      {t('next')}
                      <ChevronRight className="size-3.5" aria-hidden />
                    </span>
                    <span className="font-medium">{page.next.title}</span>
                  </Link>
                )}
              </nav>
            </article>
          ) : (
            <div className="rounded-lg border border-dashed p-10 text-center">
              <h2 className="mb-2 font-semibold text-xl">
                {t('not_found_title')}
              </h2>
              <p className="text-muted-foreground">{t('not_found_body')}</p>
            </div>
          )}
        </main>

        {page && page.toc.length > 0 && (
          <aside className="hidden xl:sticky xl:top-24 xl:block xl:max-h-[calc(100vh-8rem)] xl:w-52 xl:shrink-0 xl:overflow-y-auto">
            <PrepToc toc={page.toc} label={t('on_this_page')} />
          </aside>
        )}
      </div>
    </div>
  );
}

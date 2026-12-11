import { WikiMarkdown } from '@tuturuuu/ui/wiki/wiki-markdown';
import { WikiPageTree } from '@tuturuuu/ui/wiki/wiki-page-tree';
import { WikiTableOfContents } from '@tuturuuu/ui/wiki/wiki-table-of-contents';
import { wikiTableOfContents } from '@tuturuuu/wiki-core/source';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import {
  getClientMessages,
  WIKI_READER_CLIENT_MESSAGE_PATHS,
} from '@/i18n/client-messages';
import { type Locale, supportedLocales } from '@/i18n/routing';
import { getWikiPage, listWikiPages } from '@/lib/wiki/pages';
import { resolvePublicLumenSpace } from '@/lib/wiki/public-lumen';
import {
  authorizePublicWikiReader,
  parseWikiReaderPath,
  resolvePublicDocsSpace,
  WIKI_READER_COOKIE,
  wikiReaderBase,
} from '@/lib/wiki/public-share';
import {
  PUBLIC_DOCS_BASE_PATH,
  PUBLIC_DOCS_HANDLE,
  PUBLIC_LUMEN_BASE_PATH,
  type PublicWikiDocsHandle,
} from '@/lib/wiki/public-share-policy';

type PublicWikiSpace = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
};

async function renderPublicWikiSpace({
  locale,
  base,
  path,
  space,
}: {
  locale: Locale;
  base: string;
  path: string;
  space: PublicWikiSpace;
}) {
  const result = path ? await getWikiPage(space.id, path) : null;
  if (result?.redirectedFrom) redirect(`${base}/${result.page.path}`);
  if (path && !result) notFound();

  const [pages, t, messages] = await Promise.all([
    listWikiPages(space.id),
    getTranslations('wiki.tree'),
    getMessages(),
  ]);
  const page = result?.page;
  const headings = wikiTableOfContents(page?.body_md ?? '');

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={getClientMessages(messages, WIKI_READER_CLIENT_MESSAGE_PATHS)}
    >
      <div className="mx-auto w-full max-w-7xl px-4 py-10 md:px-8">
        <div className="mb-8 border-b pb-4">
          {page ? (
            <a
              className="text-muted-foreground text-sm hover:text-foreground"
              href={base}
            >
              {space.title}
            </a>
          ) : (
            <h1 className="font-semibold text-3xl tracking-tight">
              {space.title}
            </h1>
          )}
        </div>
        <div className="flex flex-col gap-8 lg:flex-row">
          <aside className="lg:w-60 lg:shrink-0">
            <details className="rounded-lg border p-2" open>
              <summary className="cursor-pointer px-2 py-1 font-medium text-sm">
                {t('label')}
              </summary>
              <WikiPageTree
                {...(page && { activePath: page.path })}
                hrefBase={base}
                pages={pages}
                readOnly
              />
            </details>
          </aside>
          {page ? (
            <>
              <article className="min-w-0 flex-1">
                <h1 className="mb-6 font-semibold text-3xl tracking-tight">
                  {page.title}
                </h1>
                <WikiTableOfContents
                  className="mb-6 xl:hidden"
                  headings={headings}
                  variant="inline"
                />
                <WikiMarkdown
                  hrefForPage={({
                    space: target,
                    path: targetPath,
                    fragment,
                  }) =>
                    target && target !== space.slug
                      ? '#'
                      : `${base}/${targetPath}${fragment ? `#wiki-heading-${encodeURIComponent(fragment)}` : ''}`
                  }
                  internalPrefixes={[base]}
                  markdown={page.body_md}
                  spaceSlug={space.slug}
                />
              </article>
              <WikiTableOfContents
                className="hidden xl:block xl:w-52 xl:shrink-0"
                headings={headings}
              />
            </>
          ) : (
            space.description && (
              <p className="whitespace-pre-wrap text-muted-foreground">
                {space.description}
              </p>
            )
          )}
        </div>
      </div>
    </NextIntlClientProvider>
  );
}

export async function PublicWikiReader({
  params,
}: {
  params: Promise<{ locale: string; spaceRef: string; path?: string[] }>;
}) {
  await connection();
  const {
    locale: requestedLocale,
    spaceRef,
    path: segments = [],
  } = await params;
  const locale = supportedLocales.find((value) => value === requestedLocale);
  const path = parseWikiReaderPath(segments);
  if (!locale || path === null) notFound();

  const grant = (await cookies()).get(WIKI_READER_COOKIE)?.value;
  const space = await authorizePublicWikiReader(spaceRef, grant);
  if (!space) notFound();

  return renderPublicWikiSpace({
    locale,
    base: wikiReaderBase(spaceRef),
    path,
    space,
  });
}

export async function PublicDocsWikiReader({
  params,
  handle = PUBLIC_DOCS_HANDLE,
}: {
  params: Promise<{ locale: string; path?: string[] }>;
  handle?: PublicWikiDocsHandle;
}) {
  await connection();
  const { locale: requestedLocale, path: segments = [] } = await params;
  const locale = supportedLocales.find((value) => value === requestedLocale);
  const path = parseWikiReaderPath(segments);
  if (!locale || path === null) notFound();

  const space =
    handle === 'lumen'
      ? await resolvePublicLumenSpace()
      : await resolvePublicDocsSpace();
  if (!space) notFound();

  return renderPublicWikiSpace({
    locale,
    base: handle === 'lumen' ? PUBLIC_LUMEN_BASE_PATH : PUBLIC_DOCS_BASE_PATH,
    path,
    space,
  });
}

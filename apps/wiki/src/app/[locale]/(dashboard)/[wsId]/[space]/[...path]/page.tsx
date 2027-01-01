import {
  wikiSourcePathSchema,
  wikiSourceSpaceSlugSchema,
} from '@tuturuuu/wiki-core/source';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { WikiHistory } from '../../_components/wiki-history';
import { WikiPageEditor } from '../../_components/wiki-page-editor';
import { WikiPageReader } from '../../_components/wiki-page-reader';
import { WikiSpaceShell } from '../../_components/wiki-space-shell';
import { groupWikiBacklinks } from '../../_lib/backlinks';
import { loadWikiSpace, loadWikiWorkspace, readWiki } from '../../_lib/context';
import { parseWikiRoute, wikiHref } from '../../_lib/routes';
import { WikiHistoryHeader } from '../../_components/wiki-history-header';

export const metadata: Metadata = {
  title: 'Wiki page',
  description: 'A wiki page in your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{ wsId: string; space: string; path: string[] }>;
  searchParams: Promise<{
    parent?: string | string[];
  }>;
}

/**
 * Reader, editor (`/_edit`), history (`/_history`) and new page (`/_new`).
 * Missing and unreadable pages both 404.
 */
export default async function WikiPageRoute({ params, searchParams }: Props) {
  await connection();
  const [{ wsId: ws, space, path: segments }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!wikiSourceSpaceSlugSchema.safeParse(space).success) notFound();
  const route = parseWikiRoute(segments);
  if (route.kind === 'invalid') notFound();
  // Share-token reading is not served on signed-in dashboard pages.
  const ctx = await loadWikiSpace(ws, space);
  const href = wikiHref(ws);
  const existingPaths = ctx.pages.map((page) => page.path);

  if (route.kind === 'new') {
    if (!ctx.access.canEdit) notFound();
    const parent = typeof query.parent === 'string' ? query.parent : '';
    const parentPath =
      parent &&
      wikiSourcePathSchema.safeParse(parent).success &&
      existingPaths.includes(parent)
        ? parent
        : '';
    return (
      <WikiSpaceShell activePath={parentPath || undefined} ctx={ctx} ws={ws}>
        <WikiPageEditor
          existingPaths={existingPaths}
          initial={null}
          parentPath={parentPath}
          spaceSlug={space}
          ws={ws}
          wsId={ctx.wsId}
        />
      </WikiSpaceShell>
    );
  }

  if (route.view === 'edit' && !ctx.access.canEdit) notFound();
  const { wiki } = await loadWikiWorkspace(ws);
  const page = await readWiki(() => wiki.getPage(space, route.path));
  if (page.redirected_from) {
    const target =
      route.view === 'edit'
        ? href.edit(space, page.path)
        : route.view === 'history'
          ? href.history(space, page.path)
          : href.page(space, page.path);
    redirect({ href: target, locale: (await getLocale()) as Locale });
  }

  if (route.view === 'edit') {
    return (
      <WikiSpaceShell activePath={page.path} ctx={ctx} ws={ws}>
        <WikiPageEditor
          existingPaths={existingPaths}
          initial={{
            path: page.path,
            title: page.title,
            body: page.body,
            revision: page.revision,
          }}
          spaceSlug={space}
          ws={ws}
          wsId={ctx.wsId}
        />
      </WikiSpaceShell>
    );
  }

  if (route.view === 'history') {
    const { revisions } = await readWiki(() =>
      wiki.listRevisions(space, page.path)
    );
    return (
      <WikiSpaceShell activePath={page.path} ctx={ctx} ws={ws}>
        <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-8">
          <WikiHistoryHeader
            href={href.page(space, page.path)}
            title={page.title}
          />
          <WikiHistory
            canEdit={ctx.access.canEdit}
            currentBody={page.body}
            currentRevision={page.revision}
            path={page.path}
            revisions={revisions}
            spaceSlug={space}
            ws={ws}
            wsId={ctx.wsId}
          />
        </div>
      </WikiSpaceShell>
    );
  }

  const [{ spaces }, { comments }] = await readWiki(() =>
    Promise.all([
      page.backlinks.length
        ? wiki.listSpaces()
        : Promise.resolve({ spaces: [] }),
      wiki.listComments(space, page.path),
    ])
  );
  return (
    <WikiSpaceShell activePath={page.path} ctx={ctx} ws={ws}>
      <WikiPageReader
        backlinks={groupWikiBacklinks(page.backlinks, spaces, space)}
        comments={comments}
        ctx={ctx}
        page={{ ...page, body_md: page.body }}
        ws={ws}
      />
    </WikiSpaceShell>
  );
}

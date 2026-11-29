import { createClient } from '@tuturuuu/supabase/next/server';
import {
  wikiSourcePathSchema,
  wikiSourceSpaceSlugSchema,
} from '@tuturuuu/wiki-core/source';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { listWikiPageComments } from '@/lib/wiki/comments';
import {
  getWikiPage,
  listWikiBacklinks,
  listWikiRevisions,
} from '@/lib/wiki/pages';
import { listReadableWikiSpaces } from '@/lib/wiki/spaces';
import { WikiHistory } from '../../_components/wiki-history';
import { WikiPageEditor } from '../../_components/wiki-page-editor';
import { WikiPageReader } from '../../_components/wiki-page-reader';
import { WikiSpaceShell } from '../../_components/wiki-space-shell';
import { groupWikiBacklinks } from '../../_lib/backlinks';
import { loadWikiSpace } from '../../_lib/context';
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
  const ctx = await loadWikiSpace(ws, space, null);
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
          // Cache Components keeps visited routes mounted with their state;
          // a create adds a page, so the next visit starts a blank form while
          // an unsaved draft survives navigating away and back.
          key={`new:${parentPath}:${existingPaths.length}`}
          parentPath={parentPath}
          spaceSlug={space}
          ws={ws}
          wsId={ctx.wsId}
        />
      </WikiSpaceShell>
    );
  }

  if (route.view === 'edit' && !ctx.access.canEdit) notFound();
  const found = await getWikiPage(ctx.space.id, route.path);
  if (!found) notFound();
  const { page } = found;
  if (found.redirectedFrom) {
    const target =
      route.view === 'edit'
        ? href.edit(space, page.path)
        : route.view === 'history'
          ? href.history(space, page.path)
          : href.page(space, page.path);
    redirect(target);
  }

  if (route.view === 'edit') {
    return (
      <WikiSpaceShell activePath={page.path} ctx={ctx} ws={ws}>
        <WikiPageEditor
          existingPaths={existingPaths}
          initial={{
            path: page.path,
            title: page.title,
            body: page.body_md,
            revision: page.revision,
          }}
          // A saved revision remounts the form, so the next edit starts from
          // it rather than the kept state of the previous visit.
          key={`${page.path}:${page.revision}`}
          spaceSlug={space}
          ws={ws}
          wsId={ctx.wsId}
        />
      </WikiSpaceShell>
    );
  }

  if (route.view === 'history') {
    const revisions = await listWikiRevisions(ctx.space.id, page.id);
    return (
      <WikiSpaceShell activePath={page.path} ctx={ctx} ws={ws}>
        <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-8">
          <WikiHistoryHeader
            href={href.page(space, page.path)}
            title={page.title}
          />
          <WikiHistory
            canEdit={ctx.access.canEdit}
            currentBody={page.body_md}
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

  const member = ctx.viewer.workspaceMember || ctx.spaceRole !== null;
  const actorId = ctx.viewer.userId;
  const readable = (await listReadableWikiSpaces(ctx.wsId, ctx.viewer)).map(
    ({ space: item }) => item
  );
  if (!readable.some((item) => item.id === ctx.space.id))
    readable.push(ctx.space);
  const [backlinks, comments] = await Promise.all([
    listWikiBacklinks(
      ctx.space,
      page.path,
      readable.map((item) => item.id)
    ),
    member && actorId
      ? createClient().then((supabase) =>
          listWikiPageComments({ supabase, actorId }, page.id)
        )
      : null,
  ]);
  return (
    <WikiSpaceShell activePath={page.path} ctx={ctx} ws={ws}>
      <WikiPageReader
        backlinks={groupWikiBacklinks(backlinks, readable, {
          id: ctx.space.id,
          path: page.path,
        })}
        comments={comments}
        ctx={ctx}
        page={page}
        ws={ws}
      />
    </WikiSpaceShell>
  );
}

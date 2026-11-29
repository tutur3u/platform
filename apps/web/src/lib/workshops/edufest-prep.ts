import 'server-only';

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  buildWikiTree,
  flattenWikiTree,
  wikiBreadcrumbs,
  type WikiHeading,
  type WikiPageSummary,
  type WikiTreeNode,
  wikiTableOfContents,
} from '@tuturuuu/wiki-core/source';
import {
  loadWikiSpaceForViewer,
  loadWikiWorkspaceViewer,
} from '@/lib/wiki/access';
import { getWikiPage, listWikiPages } from '@/lib/wiki/pages';

/** The staff (root) workspace space that holds the workshop preparation. */
export const EDUFEST_PREP_SPACE_SLUG = 'edufest-2026-workshop';
export const EDUFEST_PREP_BASE_PATH = '/workshops/edufest-2026/prep';
export const EDUFEST_PUBLIC_AGENDA_URL =
  'https://tuturuuu.com/roadmap/workshops/edufest-2026';

export type EdufestPrepView =
  | { state: 'signed-out' }
  /** Signed in, but neither a root member nor an invited space member. */
  | { state: 'no-access' }
  /** Readable space with no pages yet. */
  | { state: 'empty'; spaceTitle: string }
  /** The requested path does not exist (only reachable with read access). */
  | {
      state: 'not-found';
      spaceTitle: string;
      tree: WikiTreeNode<WikiPageSummary>[];
    }
  | {
      state: 'page';
      spaceTitle: string;
      tree: WikiTreeNode<WikiPageSummary>[];
      breadcrumbs: WikiPageSummary[];
      page: {
        path: string;
        title: string;
        body: string;
        updatedAt: string;
        revision: number;
      };
      toc: WikiHeading[];
      previous: WikiPageSummary | null;
      next: WikiPageSummary | null;
      redirectTo?: string;
    };

/**
 * Resolves what one viewer may see on the prep page. Everything about the
 * space (titles, tree, bodies) is loaded only after the access check passes,
 * so the gate states carry no content.
 */
export async function loadEdufestPrepView({
  userId,
  path,
}: {
  userId: string | null;
  path: string;
}): Promise<EdufestPrepView> {
  if (!userId) return { state: 'signed-out' };

  const viewer = await loadWikiWorkspaceViewer({
    wsId: ROOT_WORKSPACE_ID,
    userId,
  });
  const loaded = await loadWikiSpaceForViewer({
    wsId: ROOT_WORKSPACE_ID,
    slug: EDUFEST_PREP_SPACE_SLUG,
    viewer,
  });
  if (!loaded) return { state: 'no-access' };

  const { space } = loaded;
  const pages = await listWikiPages(space.id);
  if (pages.length === 0) return { state: 'empty', spaceTitle: space.title };

  const tree = buildWikiTree(pages);
  const ordered = flattenWikiTree(tree);
  const targetPath = path || ordered[0]?.path || '';
  const found = await getWikiPage(space.id, targetPath);
  if (!found) return { state: 'not-found', spaceTitle: space.title, tree };

  const { page, redirectedFrom } = found;
  const index = ordered.findIndex((row) => row.path === page.path);
  return {
    state: 'page',
    spaceTitle: space.title,
    tree,
    breadcrumbs: wikiBreadcrumbs(pages, page.path),
    page: {
      path: page.path,
      title: page.title,
      body: page.body_md,
      updatedAt: page.updated_at,
      revision: page.revision,
    },
    toc: wikiTableOfContents(page.body_md),
    previous: index > 0 ? (ordered[index - 1] ?? null) : null,
    next: index >= 0 ? (ordered[index + 1] ?? null) : null,
    ...(redirectedFrom && { redirectTo: page.path }),
  };
}

/**
 * Reader URL for a page path inside the prep space. Paths carry no locale
 * prefix: the locale middleware serves the viewer's language from their
 * cookie or Accept-Language, so a shared link opens in the reader's language.
 */
export function edufestPrepHref(path: string): string {
  return path ? `${EDUFEST_PREP_BASE_PATH}/${path}` : EDUFEST_PREP_BASE_PATH;
}

/** Login URL that returns the viewer to the same prep page. */
export function edufestPrepLoginHref(path: string): string {
  return `/login?nextUrl=${encodeURIComponent(edufestPrepHref(path))}`;
}

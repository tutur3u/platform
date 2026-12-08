import { isOneOriginDocumentNavigation } from '../../../packages/utils/src/one-origin-routing';

// A workspace is a UUID or one of the two reserved workspace slugs.
const BOARD_LINK =
  /^(\/(?:en|vi))?(\/(?:personal|internal|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\/boards(?:\/.*)?)$/u;

/**
 * Task board links are shared without the `/tasks` mount prefix
 * (`/<workspace>/boards/<board>?task=<task>`). Web owns no such page, so a
 * document navigation moves to the same path under the Tasks mount, keeping
 * the query. Only a workspace segment directly followed by `boards` matches.
 */
export function taskBoardLinkRedirect(
  request: Request,
  tasksMounted: (target: Request) => boolean
): Response | null {
  const url = new URL(request.url);
  const match = BOARD_LINK.exec(url.pathname);
  if (!match || !isOneOriginDocumentNavigation(request)) return null;
  const [, locale = '', path] = match;
  url.pathname = `/tasks${locale}${path}`;
  if (!tasksMounted(new Request(url))) return null;
  return new Response(null, {
    status: 307,
    headers: { Location: url.href, 'Cache-Control': 'no-store' },
  });
}

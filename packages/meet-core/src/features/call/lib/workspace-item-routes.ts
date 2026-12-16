/**
 * The fixed route table for `workspace-item` deep links. This is the ONE place
 * the per-app routes live; the owning apps' owners correct it here.
 *
 * When a dedicated app mount (`docs-app`, `sheets`, `slides`) is active, its
 * origin is supplied and deep links target the dedicated app directly:
 *   docs/doc        <docs>/<wsSlug>/<id>       (fallback <web>/<wsSlug>/documents/<id>)
 *   sheets/sheet    <sheets>/<wsSlug>/<id>     (fallback <web>/<wsSlug>/office/sheets/<id>)
 *   slides/deck     <slides>/<wsSlug>/<id>     (fallback <web>/<wsSlug>/office/slides/<id>)
 *   tasks/task      <tasks>/<wsSlug>/tasks/<id>
 *   calendar/event  <calendar>/<wsSlug>?eventId=<id>
 *   calendar/agenda <calendar>/<wsSlug>
 *
 * Origins are injected (the server resolves them from its own configuration),
 * never read from stored data or the request. Anything outside the allowlist,
 * or an origin that is not plain http(s), yields null.
 */
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { parseWorkspaceItemRef } from './workspace-item';

export interface WorkspaceItemOrigins {
  /** Web fallback origin when dedicated Docs, Sheets or Slides mounts are inactive. */
  web: string;
  /** Dedicated Docs app base when mounted, e.g. `https://tuturuuu.com/docs`. */
  docs?: string;
  /** Dedicated Sheets app base when mounted, e.g. `https://tuturuuu.com/sheets`. */
  sheets?: string;
  /** Dedicated Slides app base when mounted, e.g. `https://tuturuuu.com/slides`. */
  slides?: string;
  /** Tasks base, already following the shared-origin mount when active. */
  tasks: string;
  calendar: string;
}

export interface WorkspaceItemHrefInput {
  app: string;
  itemKind: string;
  wsId: string;
  itemId: string;
  /** The item's workspace is a personal workspace (links use its slug). */
  personal?: boolean;
}

function baseUrl(origin: string): URL | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function join(origin: string, segments: string[], query?: [string, string]) {
  const base = baseUrl(origin);
  if (!base) return null;
  const prefix = base.pathname.replace(/\/+$/u, '');
  const path = segments.map((segment) => encodeURIComponent(segment)).join('/');
  const url = new URL(`${prefix}/${path}`, base.origin);
  if (query) url.searchParams.set(query[0], query[1]);
  return url.toString();
}

/** The deep link for a shared item, or null when it is not allowlisted. */
export function buildWorkspaceItemHref(
  input: WorkspaceItemHrefInput,
  origins: WorkspaceItemOrigins
): string | null {
  const ref = parseWorkspaceItemRef({
    app: input.app,
    itemKind: input.itemKind,
    wsId: input.wsId,
    itemId: input.itemId,
  });
  if (!ref) return null;
  const slug = toWorkspaceSlug(ref.wsId, { personal: input.personal === true });
  switch (`${ref.app}/${ref.itemKind}`) {
    case 'docs/doc':
      return origins.docs
        ? join(origins.docs, [slug, ref.itemId])
        : join(origins.web, [slug, 'documents', ref.itemId]);
    case 'sheets/sheet':
      return origins.sheets
        ? join(origins.sheets, [slug, ref.itemId])
        : join(origins.web, [slug, 'office', 'sheets', ref.itemId]);
    case 'slides/deck':
      return origins.slides
        ? join(origins.slides, [slug, ref.itemId])
        : join(origins.web, [slug, 'office', 'slides', ref.itemId]);
    case 'tasks/task':
      return join(origins.tasks, [slug, 'tasks', ref.itemId]);
    case 'calendar/event':
      return join(origins.calendar, [slug], ['eventId', ref.itemId]);
    case 'calendar/agenda':
      return join(origins.calendar, [slug]);
    default:
      return null;
  }
}

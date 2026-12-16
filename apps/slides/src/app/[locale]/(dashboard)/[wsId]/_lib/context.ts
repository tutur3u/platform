import 'server-only';

import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  type OfficeItemSummary,
  workspaceOffice,
} from '@tuturuuu/internal-api/office';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { isPersonalWorkspaceSlug } from '@/lib/entry';
import { officeApiOptions, requireSlidesSession } from '@/lib/office-api';

const KIND = 'slides';
const ITEM_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Statuses Web uses for missing, hidden or disabled workspaces and items. */
const HIDDEN_STATUSES = new Set([400, 401, 403, 404]);

const noop = () => undefined;

async function readOffice<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof InternalApiError && HIDDEN_STATUSES.has(error.status))
      notFound();
    throw error;
  }
}

/**
 * Admits the session to a workspace's decks. Web checks membership and the
 * `ENABLE_SLIDES` flag; any refusal renders 404 before data is read.
 */
export const loadSlidesWorkspace = cache(async (ws: string) => {
  await requireSlidesSession();
  const options = await officeApiOptions();
  const context = await readOffice(() =>
    workspaceOffice(ws, options).getContext(KIND)
  );
  return {
    wsId: context.ws_id,
    canCreate: context.can_create,
    office: workspaceOffice(context.ws_id, options),
  };
});

export async function listSlides(
  ws: string,
  cursor: string | undefined
): Promise<{
  wsId: string;
  canCreate: boolean;
  items: OfficeItemSummary[];
  nextCursor: string | null;
}> {
  const result = await listSlidesOrNotEnabled(ws, cursor);
  if (result.status === 'not_enabled') notFound();
  return {
    wsId: result.wsId,
    canCreate: result.canCreate,
    items: result.items,
    nextCursor: result.nextCursor,
  };
}

export type SlidesListResult =
  | {
      status: 'ready';
      wsId: string;
      canCreate: boolean;
      items: OfficeItemSummary[];
      nextCursor: string | null;
    }
  | { status: 'not_enabled' };

export async function listSlidesOrNotEnabled(
  ws: string,
  cursor: string | undefined
): Promise<SlidesListResult> {
  await requireSlidesSession();
  const options = await officeApiOptions();
  // Web's items route resolves the slug, scopes items to the actor and
  // filters by the kind's flag itself, so the first page loads alongside the
  // admission check. Admission stays the gate: a refusal settles and drops the
  // page unread.
  const page = workspaceOffice(ws, options).listItems({
    kind: KIND,
    ...(cursor && ITEM_ID.test(cursor) && { cursor }),
  });
  // Marks the page handled while admission runs; every path still awaits it.
  page.catch(noop);
  let context: Awaited<
    ReturnType<ReturnType<typeof workspaceOffice>['getContext']>
  >;
  try {
    context = await workspaceOffice(ws, options).getContext(KIND);
  } catch (error) {
    await page.then(noop, noop);
    if (
      error instanceof InternalApiError &&
      HIDDEN_STATUSES.has(error.status)
    ) {
      if (
        isPersonalWorkspaceSlug(ws) &&
        (error.status === 403 || error.status === 404)
      ) {
        return { status: 'not_enabled' };
      }
      notFound();
    }
    throw error;
  }
  const result = await readOffice(() => page);
  return {
    status: 'ready',
    wsId: context.ws_id,
    canCreate: context.can_create,
    items: result.items.filter((item) => item.kind === KIND),
    nextCursor: result.next_cursor,
  };
}

/** One readable deck; missing, hidden and other kinds all render 404. */
export async function loadSlidesItem(ws: string, itemId: string) {
  if (!ITEM_ID.test(itemId)) notFound();
  const { wsId, office } = await loadSlidesWorkspace(ws);
  const result = await readOffice(() => office.getItem(itemId));
  if (result.item.kind !== KIND || !result.access.canRead) notFound();
  return { wsId, ...result };
}

import 'server-only';

import {
  InternalApiError,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import {
  type OfficeAccess,
  type OfficeItemDetail,
  type OfficeItemSummary,
  workspaceOffice,
} from '@tuturuuu/internal-api/office';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { OfficeEditorKind } from '@tuturuuu/ui/office/lib/office-content';

const ITEM_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Statuses the Office API uses for missing or hidden items. */
const HIDDEN_STATUSES = new Set([400, 401, 403, 404]);

async function officeClient(wsId: string) {
  return workspaceOffice(wsId, withForwardedInternalApiAuth(await headers()));
}

function hideDenied(error: unknown): never {
  if (error instanceof InternalApiError && HIDDEN_STATUSES.has(error.status)) {
    notFound();
  }
  throw error;
}

export async function listOfficeKindItems(
  wsId: string,
  kind: OfficeEditorKind,
  cursor: string | undefined
): Promise<{ items: OfficeItemSummary[]; nextCursor: string | null }> {
  const office = await officeClient(wsId);
  const result = await office
    .listItems({
      kind,
      ...(cursor && ITEM_ID.test(cursor) && { cursor }),
    })
    .catch(hideDenied);
  return {
    items: result.items.filter((item) => item.kind === kind),
    nextCursor: result.next_cursor,
  };
}

/**
 * Loads one item for its editor. Missing, unreadable and mismatched items all
 * render 404; edit rights come only from the access the server projects.
 */
export async function loadOfficeKindItem(
  wsId: string,
  kind: OfficeEditorKind,
  itemId: string
): Promise<{ item: OfficeItemDetail; access: OfficeAccess }> {
  if (!ITEM_ID.test(itemId)) notFound();
  const office = await officeClient(wsId);
  const result = await office.getItem(itemId).catch(hideDenied);
  if (result.item.kind !== kind || !result.access.canRead) notFound();
  return result;
}

import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import type {
  ParentPortalItemKind,
  ParentPortalPreviewItem,
  ParentPortalUsage,
} from './api';

/** Most items one publish request may carry (server and database bound). */
export const PUBLISH_BATCH_LIMIT = 100;

/**
 * Items staff may (re)publish. Published items are already visible, but an
 * invoice whose details the family lacks or has an older copy of can be shared
 * again; a changed
 * item stays hidden from the family until staff deliberately re-publish it. An
 * unavailable item's source or family is not eligible, so it can only be
 * withdrawn.
 */
export function selectableItems(items: ParentPortalPreviewItem[]) {
  return items.filter(isSelectable);
}

export function isSelectable(item: ParentPortalPreviewItem) {
  if (item.release_state === 'published') {
    return (
      CONTACTS_EDUCATION_EXTRAS &&
      item.kind === 'invoice' &&
      (item.shared_details === 'edited' || item.shared_details === 'missing')
    );
  }
  return item.release_state !== 'unavailable';
}

export function toggleSelection(current: Set<string>, id: string) {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

type GuardianList = 'learning' | 'invoices';

function listOf(kind: ParentPortalItemKind): GuardianList {
  return kind === 'invoice' ? 'invoices' : 'learning';
}

// A changed item already holds a slot; a new or withdrawn one needs another.
function needsSlot(item: ParentPortalPreviewItem) {
  return (
    item.release_state === 'unpublished' || item.release_state === 'revoked'
  );
}

/**
 * Slots left in each list a guardian can read back (results, invoices) once
 * the chosen items are counted. Unknown usage (empty page, older server)
 * leaves the lists unbounded here; the server still enforces its cap.
 */
export function remainingSlots(
  usage: ParentPortalUsage | null,
  chosen: ParentPortalPreviewItem[]
): Record<GuardianList, number> {
  const taken = (list: GuardianList) =>
    chosen.filter((item) => needsSlot(item) && listOf(item.kind) === list)
      .length;
  const left = (used: number | null, max: number, list: GuardianList) =>
    used === null ? Infinity : Math.max(0, max - used - taken(list));
  return {
    learning: left(
      usage?.learning ?? null,
      usage?.learningMax ?? 0,
      'learning'
    ),
    invoices: left(
      usage?.invoices ?? null,
      usage?.invoicesMax ?? 0,
      'invoices'
    ),
  };
}

/**
 * Why an unticked item cannot be ticked now: the batch is full, or the list
 * it would join is already at the guardian read's cap.
 */
export function selectionBlock(
  item: ParentPortalPreviewItem,
  chosen: ParentPortalPreviewItem[],
  usage: ParentPortalUsage | null
): 'batch' | 'capacity' | null {
  if (chosen.length >= PUBLISH_BATCH_LIMIT) return 'batch';
  if (
    needsSlot(item) &&
    remainingSlots(usage, chosen)[listOf(item.kind)] <= 0
  ) {
    return 'capacity';
  }
  return null;
}

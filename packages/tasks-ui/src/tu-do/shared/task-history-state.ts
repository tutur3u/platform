/**
 * History state for the URL entries the task preview writes itself.
 *
 * Routers that track history position (TanStack Router's `__TSR_index`)
 * compute Back/Forward deltas from it; an entry without it turns a refused
 * traversal into a reload. Only the router's position keys are carried over:
 * framework-internal state (Next.js `__NA`) would make that router ignore the
 * write and miss the preview's URL.
 */
const INDEX_KEY = '__TSR_index';

interface RouterPosition {
  __TSR_index?: number;
  key?: string;
  __TSR_key?: string;
}

function readIndex(): number | null {
  const state: unknown = window.history.state;
  if (!state || typeof state !== 'object') return null;
  const index = (state as Record<string, unknown>)[INDEX_KEY];
  return typeof index === 'number' && Number.isFinite(index) ? index : null;
}

function positionState(index: number | null): RouterPosition {
  if (index === null) return {};
  const key = Math.random().toString(36).slice(2, 10);
  return { __TSR_index: index, key, __TSR_key: key };
}

/** State for a preview entry pushed after the current one. */
export function previewEntryState(originalPathname: string | null) {
  const index = readIndex();
  return {
    ...positionState(index === null ? null : index + 1),
    __fakeTaskUrl: true,
    originalPathname,
  };
}

/** State for the page URL written back over the current entry. */
export function restoredEntryState() {
  return positionState(readIndex());
}

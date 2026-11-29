'use client';

import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';

export type StageOverlayPlacement =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'center';

export type StageOverlayEntry = {
  id: string;
  placement: StageOverlayPlacement;
  /** Accessible name of the region that holds the entry. */
  label: string;
  node: ReactNode;
};

const ANCHOR: Record<StageOverlayPlacement, string> = {
  'top-left': 'top-3 left-3 sm:top-4 sm:left-4',
  'top-center': 'inset-x-3 top-3 flex justify-center sm:top-4',
  'top-right': 'top-3 right-3 sm:top-4 sm:right-4',
  'bottom-left': 'bottom-3 left-3 sm:bottom-4 sm:left-4',
  'bottom-right': 'right-3 bottom-3 sm:right-4 sm:bottom-4',
  center: 'inset-0 grid place-items-center p-3',
};

/** On phones a top corner sits below a top-center entry instead of beside it. */
const BELOW_TOP_CENTER = 'max-sm:top-18';

/**
 * Where each entry sits, so entries never cover each other: one entry per
 * placement (the first wins), and top corners step below a top-center entry
 * where the stage is too narrow to hold both side by side.
 */
export function layoutStageOverlay(entries: readonly StageOverlayEntry[]) {
  const seen = new Set<StageOverlayPlacement>();
  const placed = entries.filter(({ placement }) => {
    if (seen.has(placement)) return false;
    seen.add(placement);
    return true;
  });
  const topCenter = seen.has('top-center');
  return placed.map((entry) => ({
    ...entry,
    className: cn(
      ANCHOR[entry.placement],
      topCenter &&
        (entry.placement === 'top-left' || entry.placement === 'top-right') &&
        BELOW_TOP_CENTER
    ),
  }));
}

/**
 * The stage's one shared overlay slot: room-wide things everyone should see
 * over the call and any open activity, such as the room timer and a pinned
 * join QR. The layer itself never takes clicks; only its entries do.
 */
export function StageOverlaySlot({
  entries,
}: {
  entries: readonly StageOverlayEntry[];
}) {
  const placed = layoutStageOverlay(entries);
  if (!placed.length) return null;
  return (
    <div
      className="pointer-events-none absolute inset-0 z-30"
      data-slot="stage-overlay"
    >
      {placed.map(({ id, placement, label, node, className }) => (
        <section
          key={id}
          aria-label={label}
          className={cn('pointer-events-none absolute', className)}
          data-placement={placement}
          data-testid={`stage-overlay-${id}`}
        >
          <div className="pointer-events-auto">{node}</div>
        </section>
      ))}
    </div>
  );
}

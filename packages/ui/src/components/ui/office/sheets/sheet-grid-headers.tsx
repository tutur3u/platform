'use client';

import { cn } from '@tuturuuu/utils/format';
import type { Bounds, PaneSpan } from './geometry';

export interface SheetHeaderStripProps {
  readonly axis: 'column' | 'row';
  readonly pane: PaneSpan;
  /** Offset of the strip along its own axis, in viewport pixels. */
  readonly offset: number;
  /** Header thickness across the axis. */
  readonly thickness: number;
  readonly bounds: Bounds;
  readonly label: (index: number) => string;
}

/** Column or row headers for one frozen or scrolling pane. */
export function SheetHeaderStrip({
  axis,
  pane,
  offset,
  thickness,
  bounds,
  label,
}: SheetHeaderStripProps) {
  if (pane.extent <= 0) return null;
  const isColumn = axis === 'column';
  const first = isColumn ? bounds.firstColumn : bounds.firstRow;
  const last = isColumn ? bounds.lastColumn : bounds.lastRow;

  return (
    <div
      role={isColumn ? 'row' : undefined}
      aria-rowindex={isColumn ? 1 : undefined}
      aria-hidden={isColumn ? undefined : true}
      className="absolute overflow-hidden bg-muted"
      style={
        isColumn
          ? { left: offset, top: 0, width: pane.extent, height: thickness }
          : { left: 0, top: offset, width: thickness, height: pane.extent }
      }
    >
      {pane.tracks.map((track) => {
        const highlighted = track.index >= first && track.index <= last;
        return (
          <div
            key={track.index}
            role={isColumn ? 'columnheader' : undefined}
            aria-colindex={isColumn ? track.index + 1 : undefined}
            data-header-column={isColumn ? track.index : undefined}
            data-header-row={isColumn ? undefined : track.index}
            className={cn(
              'absolute flex select-none items-center justify-center truncate border-border border-r border-b text-muted-foreground text-xs tabular-nums',
              highlighted && 'bg-accent font-medium text-accent-foreground'
            )}
            style={
              isColumn
                ? {
                    left: track.start,
                    top: 0,
                    width: track.size,
                    height: thickness,
                  }
                : {
                    left: 0,
                    top: track.start,
                    width: thickness,
                    height: track.size,
                  }
            }
          >
            {label(track.index)}
          </div>
        );
      })}
    </div>
  );
}

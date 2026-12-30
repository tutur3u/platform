export const MINUTES_PER_DAY = 1440;
export const DEFAULT_HOUR_HEIGHT = 60;

export interface TimedLayoutInput {
  id: string;
  startMinutes: number;
  endMinutes: number;
}

export interface DayEventLayoutOptions {
  hourHeight?: number;
  minimumHeight?: number;
}

export interface PositionedDayEvent<T extends TimedLayoutInput> {
  event: T;
  clippedStartMinutes: number;
  clippedEndMinutes: number;
  paintEndMinutes: number;
  startsBeforeDay: boolean;
  endsAfterDay: boolean;
  column: number;
  totalColumns: number;
  top: number;
  height: number;
}

interface ClippedEntry<T extends TimedLayoutInput> {
  event: T;
  clippedStart: number;
  clippedEnd: number;
  startsBeforeDay: boolean;
  endsAfterDay: boolean;
}

/**
 * Computes side-by-side columns and clipped vertical bounds for timed events on
 * one day, mirroring Flutter's `calculateEventLayout` and `timed_event_geometry`.
 * Real half-open intervals `[start, end)` decide column overlaps; very short
 * events expand to a readable minimum height without overlapping the next
 * event's tap target in the same column or next overlap component.
 */
export function calculateDayEventLayout<T extends TimedLayoutInput>(
  events: readonly T[],
  options: DayEventLayoutOptions = {}
): PositionedDayEvent<T>[] {
  const hourHeight = options.hourHeight ?? DEFAULT_HOUR_HEIGHT;
  const minimumHeight = options.minimumHeight ?? Math.max(hourHeight / 4, 22);
  const minDurationMinutes = (minimumHeight / hourHeight) * 60;

  const clipped: ClippedEntry<T>[] = [];
  for (const event of events) {
    const isZeroAtMidnight = event.startMinutes === 0 && event.endMinutes === 0;
    if (
      event.endMinutes < event.startMinutes ||
      (!isZeroAtMidnight && event.endMinutes <= 0) ||
      event.startMinutes >= MINUTES_PER_DAY
    ) {
      continue;
    }
    const clippedStart = Math.max(
      0,
      Math.min(MINUTES_PER_DAY, event.startMinutes)
    );
    const clippedEnd = Math.max(0, Math.min(MINUTES_PER_DAY, event.endMinutes));
    if (clippedEnd < clippedStart) continue;
    clipped.push({
      event,
      clippedStart,
      clippedEnd,
      startsBeforeDay: event.startMinutes < 0,
      endsAfterDay: event.endMinutes > MINUTES_PER_DAY,
    });
  }

  if (clipped.length === 0) return [];

  const effectiveEnd = (entry: ClippedEntry<T>): number =>
    entry.clippedEnd > entry.clippedStart
      ? entry.clippedEnd
      : Math.min(MINUTES_PER_DAY, entry.clippedStart + 1);

  clipped.sort((a, b) => {
    if (a.clippedStart !== b.clippedStart) {
      return a.clippedStart - b.clippedStart;
    }
    const aDur = a.clippedEnd - a.clippedStart;
    const bDur = b.clippedEnd - b.clippedStart;
    if (aDur !== bDur) return bDur - aDur;
    return a.event.id.localeCompare(b.event.id);
  });

  // Partition into overlap components so minimum paint heights stay capped
  // before the next component starts. Zero-duration events occupy a 1-minute
  // layout span so simultaneous events share a component side-by-side.
  const paintEnds = new Map<T, number>();
  let componentStart = 0;
  const firstEntry = clipped[0];
  if (!firstEntry) return [];
  let componentEnd = effectiveEnd(firstEntry);

  const sealComponent = (exclusiveEnd: number) => {
    const nextEntry =
      exclusiveEnd < clipped.length ? clipped[exclusiveEnd] : undefined;
    const nextStart = nextEntry ? nextEntry.clippedStart : null;
    for (let i = componentStart; i < exclusiveEnd; i++) {
      const entry = clipped[i];
      if (!entry) continue;
      const minEnd = Math.min(
        MINUTES_PER_DAY,
        Math.max(effectiveEnd(entry), entry.clippedStart + minDurationMinutes)
      );
      let paintEnd = minEnd;
      if (nextStart !== null && nextStart < paintEnd) {
        paintEnd = Math.max(effectiveEnd(entry), nextStart);
      }
      paintEnds.set(entry.event, paintEnd);
    }
  };

  for (let i = 1; i < clipped.length; i++) {
    const entry = clipped[i];
    if (!entry) continue;
    const entryEffEnd = effectiveEnd(entry);
    if (entry.clippedStart >= componentEnd) {
      sealComponent(i);
      componentStart = i;
      componentEnd = entryEffEnd;
    } else if (entryEffEnd > componentEnd) {
      componentEnd = entryEffEnd;
    }
  }
  sealComponent(clipped.length);

  // Greedy interval-graph column assignment per overlap component.
  const assignments: { entry: ClippedEntry<T>; column: number }[] = [];
  const columnEnds: number[] = [];
  const result: PositionedDayEvent<T>[] = [];

  const flushGroup = () => {
    const totalColumns = columnEnds.length;
    for (let i = 0; i < assignments.length; i++) {
      const current = assignments[i];
      if (!current) continue;
      let paintEnd =
        paintEnds.get(current.entry.event) ?? current.entry.clippedEnd;
      for (let j = i + 1; j < assignments.length; j++) {
        const later = assignments[j];
        if (!later || later.column !== current.column) continue;
        if (later.entry.clippedStart < paintEnd) {
          paintEnd = Math.max(
            effectiveEnd(current.entry),
            later.entry.clippedStart
          );
        }
        break;
      }
      const top = (current.entry.clippedStart / 60) * hourHeight;
      const height =
        ((paintEnd - current.entry.clippedStart) / 60) * hourHeight;
      result.push({
        event: current.entry.event,
        clippedStartMinutes: current.entry.clippedStart,
        clippedEndMinutes: current.entry.clippedEnd,
        paintEndMinutes: paintEnd,
        startsBeforeDay: current.entry.startsBeforeDay,
        endsAfterDay: current.entry.endsAfterDay,
        column: current.column,
        totalColumns,
        top,
        height,
      });
    }
    assignments.length = 0;
    columnEnds.length = 0;
  };

  for (const entry of clipped) {
    const entryEffEnd = effectiveEnd(entry);
    if (
      columnEnds.length > 0 &&
      columnEnds.every((end) => entry.clippedStart >= end)
    ) {
      flushGroup();
    }

    let column = -1;
    for (let col = 0; col < columnEnds.length; col++) {
      const colEnd = columnEnds[col];
      if (colEnd !== undefined && entry.clippedStart >= colEnd) {
        column = col;
        columnEnds[col] = entryEffEnd;
        break;
      }
    }
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(entryEffEnd);
    }
    assignments.push({ entry, column });
  }

  flushGroup();
  return result;
}

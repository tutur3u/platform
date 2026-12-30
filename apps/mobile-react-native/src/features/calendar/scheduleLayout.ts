import {
  buildUnifiedTimelineAxis,
  createStandardDayHours,
  resolveCalendarHue,
  STANDARD_MINUTES_PER_DAY,
  type DayAxisMapping,
  type DayAxisSlotPlacement,
  type UnifiedAxisSlot,
  type UnifiedTimelineAxis,
} from './timelineAxis';
import type { CalendarAllDayEntry, CalendarEventItem } from './types';

export {
  buildUnifiedTimelineAxis,
  createStandardDayHours,
  resolveCalendarHue,
  STANDARD_MINUTES_PER_DAY,
  type DayAxisMapping,
  type DayAxisSlotPlacement,
  type UnifiedAxisSlot,
  type UnifiedTimelineAxis,
};

export const DEFAULT_HOUR_HEIGHT = 60;

export interface TimedLayoutInput {
  id: string;
  startMinutes: number;
  endMinutes: number;
}

export interface DayEventLayoutOptions {
  hourHeight?: number;
  minimumHeight?: number;
  /** Total elapsed minutes in the rendered day (e.g., 1380, 1440, or 1500 on DST days). */
  dayDurationMinutes?: number;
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

export interface PackedAllDaySpan {
  entry: CalendarAllDayEntry;
  row: number;
  spanColumns: number;
  isMerged?: boolean;
  mergedEventIds?: readonly string[];
  mergedEvents?: readonly CalendarEventItem[];
}

export interface AllDayLayoutResult {
  spans: readonly PackedAllDaySpan[];
  rowCount: number;
}

interface ClippedEntry<T extends TimedLayoutInput> {
  event: T;
  clippedStart: number;
  clippedEnd: number;
  effectiveEnd: number;
  startsBeforeDay: boolean;
  endsAfterDay: boolean;
}

interface RawAllDaySpan {
  entry: CalendarAllDayEntry;
  isMultiDay: boolean;
  isMerged: boolean;
  mergedEventIds: readonly string[];
  mergedEvents: readonly CalendarEventItem[];
}

/**
 * Projects a day's timed events onto a unified multi-day axis and lays out
 * overlapping columns in axis space so every event aligns with the shared gutter.
 */
export function calculateUnifiedDayEventLayout<T extends TimedLayoutInput>(
  events: readonly T[],
  mapping: DayAxisMapping,
  totalAxisMinutes: number,
  options: Omit<DayEventLayoutOptions, 'dayDurationMinutes'> = {}
): PositionedDayEvent<T>[] {
  const projected = events.map((event) => {
    if (event.endMinutes < event.startMinutes) {
      return {
        original: event,
        id: event.id,
        startMinutes: event.startMinutes,
        endMinutes: event.endMinutes,
      };
    }
    const isZeroDuration = event.startMinutes === event.endMinutes;
    const axisStart = mapping.mapElapsedMinute(event.startMinutes, false);
    const axisEnd = isZeroDuration
      ? axisStart
      : mapping.mapElapsedMinute(event.endMinutes, true);
    return {
      original: event,
      id: event.id,
      startMinutes: axisStart,
      endMinutes: axisEnd,
    };
  });

  return calculateDayEventLayout(projected, {
    ...options,
    dayDurationMinutes: totalAxisMinutes,
  }).map((item) => ({
    ...item,
    event: item.event.original,
  }));
}

/**
 * Computes side-by-side columns and vertical geometry for timed events within a
 * single calendar day of arbitrary length (supporting 23h/24h/25h DST days).
 * Zero-duration point events retain a 1-minute effective interval for column
 * packing so coincident events sit side-by-side with a readable tap target.
 */
export function calculateDayEventLayout<T extends TimedLayoutInput>(
  events: readonly T[],
  options: DayEventLayoutOptions = {}
): PositionedDayEvent<T>[] {
  const hourHeight = options.hourHeight ?? DEFAULT_HOUR_HEIGHT;
  const dayDuration = Math.max(
    60,
    options.dayDurationMinutes ?? STANDARD_MINUTES_PER_DAY
  );
  const minimumHeight = options.minimumHeight ?? Math.max(hourHeight / 4, 24);
  const minDurationMinutes = (minimumHeight / hourHeight) * 60;

  const clipped: ClippedEntry<T>[] = [];
  for (const event of events) {
    if (event.endMinutes < event.startMinutes) continue;
    const isZeroAtMidnight = event.startMinutes === 0 && event.endMinutes === 0;
    if (
      !isZeroAtMidnight &&
      (event.endMinutes <= 0 || event.startMinutes >= dayDuration)
    ) {
      continue;
    }
    const clippedStart = Math.max(0, Math.min(dayDuration, event.startMinutes));
    const clippedEnd = Math.max(0, Math.min(dayDuration, event.endMinutes));
    if (clippedEnd < clippedStart) continue;
    const effectiveEnd =
      clippedEnd === clippedStart
        ? Math.min(dayDuration, clippedStart + 1)
        : clippedEnd;
    clipped.push({
      event,
      clippedStart,
      clippedEnd,
      effectiveEnd,
      startsBeforeDay: event.startMinutes < 0,
      endsAfterDay: event.endMinutes > dayDuration,
    });
  }

  if (clipped.length === 0) return [];

  clipped.sort((a, b) => {
    if (a.clippedStart !== b.clippedStart) {
      return a.clippedStart - b.clippedStart;
    }
    const aDur = a.effectiveEnd - a.clippedStart;
    const bDur = b.effectiveEnd - b.clippedStart;
    if (aDur !== bDur) return bDur - aDur;
    return a.event.id.localeCompare(b.event.id);
  });

  const paintEnds = new Map<T, number>();
  let componentStart = 0;
  const firstEntry = clipped[0];
  if (!firstEntry) return [];
  let componentEnd = firstEntry.effectiveEnd;

  const sealComponent = (exclusiveEnd: number) => {
    const nextEntry =
      exclusiveEnd < clipped.length ? clipped[exclusiveEnd] : undefined;
    const nextStart = nextEntry ? nextEntry.clippedStart : null;
    for (let i = componentStart; i < exclusiveEnd; i++) {
      const entry = clipped[i];
      if (!entry) continue;
      let paintEnd = Math.min(
        dayDuration,
        Math.max(entry.effectiveEnd, entry.clippedStart + minDurationMinutes)
      );
      if (nextStart !== null && nextStart < paintEnd) {
        paintEnd = Math.max(entry.effectiveEnd, nextStart);
      }
      paintEnds.set(entry.event, paintEnd);
    }
  };

  for (let i = 1; i < clipped.length; i++) {
    const entry = clipped[i];
    if (!entry) continue;
    if (entry.clippedStart >= componentEnd) {
      sealComponent(i);
      componentStart = i;
      componentEnd = entry.effectiveEnd;
    } else if (entry.effectiveEnd > componentEnd) {
      componentEnd = entry.effectiveEnd;
    }
  }
  sealComponent(clipped.length);

  const assignments: { entry: ClippedEntry<T>; column: number }[] = [];
  const columnEnds: number[] = [];
  const result: PositionedDayEvent<T>[] = [];

  const flushGroup = () => {
    const totalColumns = columnEnds.length;
    for (let i = 0; i < assignments.length; i++) {
      const current = assignments[i];
      if (!current) continue;
      let paintEnd =
        paintEnds.get(current.entry.event) ?? current.entry.effectiveEnd;
      for (let j = i + 1; j < assignments.length; j++) {
        const later = assignments[j];
        if (!later || later.column !== current.column) continue;
        if (later.entry.clippedStart < paintEnd) {
          paintEnd = Math.max(
            current.entry.effectiveEnd,
            later.entry.clippedStart
          );
        }
        break;
      }
      const top = (current.entry.clippedStart / 60) * hourHeight;
      const height = Math.max(
        ((paintEnd - current.entry.clippedStart) / 60) * hourHeight,
        1
      );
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
        columnEnds[col] = entry.effectiveEnd;
        break;
      }
    }
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(entry.effectiveEnd);
    }
    assignments.push({ entry, column });
  }

  flushGroup();
  return result;
}

/**
 * Packs multi-day all-day bars into the fewest non-overlapping horizontal rows:
 * 1. Normalizes spans to the visible columns.
 * 2. Merges consecutive single-day events with identical normalized title and tone
 *    (matching Flutter's `all_day_layout.dart` Pass 2).
 * 3. Packs spans longest-first into a 2D occupied grid.
 */
export function calculateAllDayLayout(
  columnCount: number,
  entries: readonly CalendarAllDayEntry[]
): AllDayLayoutResult {
  if (columnCount <= 0 || entries.length === 0) {
    return { spans: [], rowCount: 0 };
  }

  // Pass 1: Normalize column bounds.
  const rawSpans: RawAllDaySpan[] = entries.map((entry) => {
    const start = Math.max(0, Math.min(columnCount - 1, entry.startDayIndex));
    const end = Math.max(start, Math.min(columnCount - 1, entry.endDayIndex));
    const isMultiDay =
      end > start ||
      Boolean(entry.continuesBefore) ||
      Boolean(entry.continuesAfter);
    return {
      entry: { ...entry, startDayIndex: start, endDayIndex: end },
      isMultiDay,
      isMerged: false,
      mergedEventIds: [],
      mergedEvents: [],
    };
  });

  // Pass 2: Merge consecutive single-day events sharing normalized title and tone.
  const mergedSpans: RawAllDaySpan[] = [];
  const singleDayGroups = new Map<string, RawAllDaySpan[]>();

  for (const span of rawSpans) {
    if (
      span.isMultiDay ||
      span.entry.startDayIndex !== span.entry.endDayIndex
    ) {
      mergedSpans.push(span);
    } else {
      const key = `${span.entry.event.title.toLowerCase().trim()}|${span.entry.event.tone ?? 'blue'}`;
      const existing = singleDayGroups.get(key);
      if (existing) {
        existing.push(span);
      } else {
        singleDayGroups.set(key, [span]);
      }
    }
  }

  for (const group of singleDayGroups.values()) {
    group.sort((a, b) => {
      if (a.entry.startDayIndex !== b.entry.startDayIndex) {
        return a.entry.startDayIndex - b.entry.startDayIndex;
      }
      return a.entry.event.id.localeCompare(b.entry.event.id);
    });

    let current = group[0];
    if (!current) continue;
    let mergedIds = [current.entry.event.id];
    let mergedEvents = [current.entry.event];

    for (let i = 1; i < group.length; i += 1) {
      const next = group[i];
      if (!next) continue;
      if (next.entry.startDayIndex === current.entry.endDayIndex + 1) {
        mergedIds = [...mergedIds, next.entry.event.id];
        mergedEvents = [...mergedEvents, next.entry.event];
        current = {
          entry: {
            ...current.entry,
            endDayIndex: next.entry.endDayIndex,
          },
          isMultiDay: false,
          isMerged: true,
          mergedEventIds: mergedIds,
          mergedEvents,
        };
      } else {
        mergedSpans.push(current);
        current = next;
        mergedIds = [next.entry.event.id];
        mergedEvents = [next.entry.event];
      }
    }
    mergedSpans.push(current);
  }

  // Pass 3: Pack longest spans first into minimal rows.
  const sorted = mergedSpans
    .map((span) => ({
      ...span,
      spanColumns: span.entry.endDayIndex - span.entry.startDayIndex + 1,
    }))
    .sort((a, b) => {
      if (b.spanColumns !== a.spanColumns) return b.spanColumns - a.spanColumns;
      if (a.entry.startDayIndex !== b.entry.startDayIndex) {
        return a.entry.startDayIndex - b.entry.startDayIndex;
      }
      return a.entry.event.id.localeCompare(b.entry.event.id);
    });

  const occupied: boolean[][] = Array.from({ length: columnCount }, () => []);
  const spans: PackedAllDaySpan[] = [];
  let maxRow = -1;

  for (const item of sorted) {
    let row = 0;
    while (true) {
      let fits = true;
      for (
        let col = item.entry.startDayIndex;
        col <= item.entry.endDayIndex;
        col++
      ) {
        const colRows = occupied[col];
        if (colRows?.[row]) {
          fits = false;
          break;
        }
      }
      if (fits) {
        for (
          let col = item.entry.startDayIndex;
          col <= item.entry.endDayIndex;
          col++
        ) {
          const colRows = occupied[col];
          if (colRows) colRows[row] = true;
        }
        break;
      }
      row += 1;
    }
    if (row > maxRow) maxRow = row;
    spans.push({
      entry: item.entry,
      row,
      spanColumns: item.spanColumns,
      ...(item.isMerged
        ? {
            isMerged: true,
            mergedEventIds: item.mergedEventIds,
            mergedEvents: item.mergedEvents,
          }
        : {}),
    });
  }

  return { spans, rowCount: maxRow + 1 };
}

import type { SheetAxis, SheetCellAddress, SheetSelection } from './types';

/** Browsers stop laying out scroll content near 33.5M px; stay well below. */
export const MAX_SCROLL_EXTENT = 10_000_000;
export const OVERSCAN_TRACKS = 2;

export interface Track {
  readonly index: number;
  readonly start: number;
  readonly size: number;
}

export interface Bounds {
  readonly firstColumn: number;
  readonly lastColumn: number;
  readonly firstRow: number;
  readonly lastRow: number;
}

export interface PaneSpan {
  /** Pixel width or height of the pane. */
  readonly extent: number;
  /** Pixel subtracted from a track offset to place it inside the pane. */
  readonly origin: number;
  readonly firstIndex: number;
  /** Exclusive. */
  readonly endIndex: number;
  readonly tracks: readonly Track[];
}

const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value;

export function selectionBounds(selection: SheetSelection): Bounds {
  const { anchor, focus } = selection;
  return {
    firstColumn: Math.min(anchor.column, focus.column),
    lastColumn: Math.max(anchor.column, focus.column),
    firstRow: Math.min(anchor.row, focus.row),
    lastRow: Math.max(anchor.row, focus.row),
  };
}

export function isInBounds(bounds: Bounds, cell: SheetCellAddress): boolean {
  return (
    cell.column >= bounds.firstColumn &&
    cell.column <= bounds.lastColumn &&
    cell.row >= bounds.firstRow &&
    cell.row <= bounds.lastRow
  );
}

export function moveFocus(
  selection: SheetSelection,
  target: SheetCellAddress,
  extend: boolean,
  columns: SheetAxis,
  rows: SheetAxis
): SheetSelection {
  const focus = {
    column: clamp(target.column, 0, columns.maxIndex),
    row: clamp(target.row, 0, rows.maxIndex),
  };
  return extend
    ? { anchor: selection.anchor, focus }
    : { anchor: focus, focus };
}

export function defaultColumnLabel(column: number): string {
  let number = column + 1;
  let label = '';
  while (number > 0) {
    label = String.fromCharCode(65 + ((number - 1) % 26)) + label;
    number = Math.floor((number - 1) / 26);
  }
  return label;
}

export function frozenExtent(axis: SheetAxis, count: number): number {
  if (count <= 0) return 0;
  return count > axis.maxIndex ? axis.sheetEnd : axis.offset(count);
}

function tracksBetween(
  axis: SheetAxis,
  start: number,
  end: number,
  origin: number
) {
  const tracks: Track[] = [];
  for (let index = start; index < end; index += 1) {
    tracks.push({
      index,
      start: axis.offset(index) - origin,
      size: axis.size(index),
    });
  }
  return tracks;
}

/** Frozen and scrolling panes along one axis for the current viewport. */
export function axisPanes(
  axis: SheetAxis,
  frozenCount: number,
  scroll: number,
  viewport: number
): { frozen: PaneSpan; scrolling: PaneSpan } {
  const frozenEnd = clamp(frozenCount, 0, axis.maxIndex + 1);
  const frozenSize = frozenExtent(axis, frozenEnd);
  const frozen: PaneSpan = {
    extent: Math.min(frozenSize, viewport),
    origin: 0,
    firstIndex: 0,
    endIndex: frozenEnd,
    tracks: tracksBetween(axis, 0, frozenEnd, 0),
  };
  const origin = frozenSize + Math.max(0, Math.round(scroll));
  const extent = Math.max(0, viewport - frozenSize);
  let tracks: Track[] = [];
  if (frozenEnd <= axis.maxIndex && extent > 0 && origin < axis.sheetEnd) {
    const span = axis.visibleSpan(origin, Math.round(extent));
    const start = Math.max(frozenEnd, span.start - OVERSCAN_TRACKS);
    const end = Math.min(axis.maxIndex + 1, span.end + OVERSCAN_TRACKS);
    tracks = tracksBetween(axis, start, end, origin);
  }
  const scrolling = {
    extent,
    origin,
    firstIndex: frozenEnd,
    endIndex: axis.maxIndex + 1,
    tracks,
  };
  return { frozen, scrolling };
}

/** Pixel span of an inclusive index range inside a pane, or null when outside it. */
export function paneRect(
  axis: SheetAxis,
  pane: PaneSpan,
  first: number,
  last: number
): { start: number; size: number } | null {
  const from = Math.max(first, pane.firstIndex);
  const to = Math.min(last, pane.endIndex - 1);
  if (from > to) return null;
  const start = axis.offset(from);
  return {
    start: start - pane.origin,
    size: axis.offset(to) + axis.size(to) - start,
  };
}

/** Where one track lies in the panes of its axis, measured from the first pane. */
export function trackPlace(
  axis: SheetAxis,
  panes: { frozen: PaneSpan; scrolling: PaneSpan },
  index: number
) {
  const isFrozen = index < panes.frozen.endIndex;
  const pane = isFrozen ? panes.frozen : panes.scrolling;
  return {
    pane: { start: isFrozen ? 0 : panes.frozen.extent, size: pane.extent },
    track: { start: axis.offset(index) - pane.origin, size: axis.size(index) },
  };
}

/** Scroll offset that keeps a track fully inside the scrolling pane. */
export function scrollToReveal(
  axis: SheetAxis,
  index: number,
  frozenCount: number,
  scroll: number,
  viewport: number
): number {
  if (index < frozenCount) return scroll;
  const frozenSize = frozenExtent(axis, frozenCount);
  const start = axis.offset(index) - frozenSize;
  const end = start + axis.size(index);
  const extent = Math.max(0, viewport - frozenSize);
  if (start < scroll) return start;
  if (end > scroll + extent) return Math.max(0, end - extent);
  return scroll;
}

/** Number of tracks a page key moves by, at least one. */
export function pageStep(axis: SheetAxis, viewport: number): number {
  return Math.max(1, Math.floor(viewport / Math.max(1, axis.size(0))) - 1);
}

export const isTrackRendered = (
  pane: { frozen: PaneSpan; scrolling: PaneSpan },
  index: number
) =>
  [pane.frozen, pane.scrolling].some((part) =>
    part.tracks.some((t) => t.index === index)
  );

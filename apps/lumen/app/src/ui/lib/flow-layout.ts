/** Where the parts of a picture from left to right go, in pixels. Nothing here knows what is drawn. */
export interface FlowPart { id: string; value: number }
export interface FlowWay { from: string; to: string; value: number }
export interface PlacedPart extends FlowPart { column: number; /** The row holds the words. */ row: number; rowHeight: number; bar: number; barHeight: number }
export interface PlacedWay extends FlowWay { start: number; end: number; width: number }

/** Room for two lines of words. */
const ROW = 44;
const GAP = 12;
/** How high everything together is, without gaps. */
const PLOT = 200;
/** One file among thousands is still a line one can see. */
const THIN = 1.5;

/** Every width follows its number on one scale for the whole picture, so parts can be compared across columns. */
export function flowLayout(columns: readonly (readonly FlowPart[])[], ways: readonly FlowWay[]) {
  const scale = PLOT / Math.max(1, ...columns.map((parts) => parts.reduce((sum, part) => sum + part.value, 0)));
  const width = (value: number) => Math.max(THIN, value * scale);
  const shown = ways.filter((way) => way.value > 0);
  const sum = (list: readonly FlowWay[]) => list.reduce((all, way) => all + width(way.value), 0);
  const placed = columns.map((parts, column) => {
    let row = 0;
    return parts.filter((part) => part.value > 0).map((part): PlacedPart => {
      const barHeight = Math.max(width(part.value), sum(shown.filter((way) => way.from === part.id)), sum(shown.filter((way) => way.to === part.id)));
      const rowHeight = Math.max(ROW, barHeight);
      const item = { ...part, column, row, rowHeight, bar: row + (rowHeight - barHeight) / 2, barHeight };
      row += rowHeight + GAP;
      return item;
    });
  });
  const tall = (parts: PlacedPart[]) => parts.length ? parts.at(-1)!.row + parts.at(-1)!.rowHeight : 0;
  const height = Math.max(0, ...placed.map(tall));
  const parts = placed.flatMap((column) => { const down = (height - tall(column)) / 2; return column.map((part) => ({ ...part, row: part.row + down, bar: part.bar + down })); });
  // Ways leave and arrive in the order of the parts they join, so as few as possible cross.
  const at = new Map(parts.map((part, index) => [part.id, { part, index, out: part.bar, in: part.bar }]));
  const joined = shown.filter((way) => at.has(way.from) && at.has(way.to));
  const starts = new Map<FlowWay, number>();
  for (const way of [...joined].sort((a, b) => at.get(a.to)!.index - at.get(b.to)!.index)) { const from = at.get(way.from)!; starts.set(way, from.out); from.out += width(way.value); }
  const placedWays = [...joined].sort((a, b) => at.get(a.from)!.index - at.get(b.from)!.index)
    .map((way): PlacedWay => { const to = at.get(way.to)!; const end = to.in; to.in += width(way.value); return { ...way, start: starts.get(way)!, end, width: width(way.value) }; });
  return { parts, ways: placedWays, height };
}

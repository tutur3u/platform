/** Width of one type in the bar, in pixels: its mark and count, and its name when there is room. */
const markWidth = (count: number) => 42 + String(count).length * 8;
/** In the row nothing beside the bar gives way, so there a type counts with all of its space. */
const EXACT = 6;
const nameWidth = (name: string) => 6 + Math.min(160, name.length * 7.5);
/** The bar's own edges and its menu button, and how much wider that is when it says how many types are in it. */
const FRAME = 56;
const MORE = 24;

/** The types that fit in the bar, in order, and whether their names do too. The rest is in the bar's menu. */
export function fitTypes<T extends { count: number; name: string }>(types: T[], room: number, compact = false): { inBar: T[]; named: boolean } {
  const width = (count: number) => markWidth(count) + (compact ? EXACT : 0);
  const marks = types.reduce((sum, { count }) => sum + width(count), FRAME);
  const named = !compact && marks + types.reduce((sum, { name }) => sum + nameWidth(name), 0) <= room;
  let left = room - FRAME - (marks > room ? MORE : 0);
  return { named, inBar: types.filter(({ count }) => (left -= width(count)) >= 0) };
}

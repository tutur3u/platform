/** One instance per widget. IDs are stable across languages and devices. */
export const pinnedBoardId = 'vision-board' as const;
/** Drawn from tasks and events. An account has no numbers for them yet. */
export const localWidgets = [
  'tasks-today',
  'tasks-week',
  'tasks-map',
  'day-line',
  'week-ahead',
] as const;
/** All of them, on this Mac and in every account. */
export const cards = [
  'calendar',
  'tasks',
  'recent',
  'habits',
  ...localWidgets,
  'water',
  'focus',
  'garden',
] as const;
export type LocalCard = (typeof localWidgets)[number];
export type Card = (typeof cards)[number];
export type Layout = { id: Card; wide: boolean }[];
/** What the earlier page of this Mac can show. It stays until nobody needs it. */
export const localCards: readonly Card[] = [
  'calendar',
  'tasks',
  ...localWidgets,
];
export const defaults = (available: readonly Card[] = cards): Layout =>
  cards
    .slice(0, 4)
    .filter((id) => available.includes(id))
    .map((id) => ({
      id,
      wide: id === 'recent' || id === 'habits',
    }));

/** Null only before a workspace has its own layout. Keep an explicit empty list. */
export type LayoutSnapshot = { revision: string; layout: Layout | null };

export function readLayout(
  value: unknown,
  available: readonly Card[] = cards
): Layout {
  if (!Array.isArray(value) || value.length > 128)
    throw new Error('Invalid layout');
  const result: Layout = [];
  for (const entry of value) {
    if (
      !entry ||
      !available.includes(entry.id) ||
      typeof entry.wide !== 'boolean' ||
      result.some((item) => item.id === entry.id)
    )
      continue;
    result.push({ id: entry.id, wide: entry.wide });
  }
  return result;
}

export function checkedLayout(
  value: unknown,
  available: readonly Card[] = cards
): Layout {
  const layout = readLayout(value, available);
  if (
    !Array.isArray(value) ||
    layout.length !== value.length ||
    value.some((item) => Object.keys(item).length !== 2)
  )
    throw new Error('Invalid card');
  return layout;
}

export function move(layout: Layout, index: number, by: number): Layout {
  const card = layout[index];
  if (!card || !layout[index + by] || !by) return layout;
  const next = [...layout];
  next.splice(index, 1);
  next.splice(index + by, 0, card);
  return next;
}

/** A lone half row fills the space without changing its saved preference. */
export function spans(layout: Layout): Set<Card> {
  const full = new Set<Card>();
  for (let i = 0; i < layout.length; i++) {
    const item = layout[i]!;
    if (item.wide || !layout[i + 1] || layout[i + 1]?.wide) full.add(item.id);
    else i++;
  }
  return full;
}

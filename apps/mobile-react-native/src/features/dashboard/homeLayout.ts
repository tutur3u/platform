import type { HabitEntry, HabitStreakSummary } from '../../logic/habits';

export const cardIds = [
  'habits',
  'water',
  'focus',
  'tasks',
  'calendar',
  'week-ahead',
  'tasks-week',
  'garden',
] as const;

export type CardId = (typeof cardIds)[number];
export type HomeLayout = readonly { id: CardId; wide: boolean }[];

export function defaultLayout(): HomeLayout {
  return cardIds.map((id) => ({
    id,
    wide: id === 'habits' || id === 'garden',
  }));
}

export function readLayout(
  raw: string | null,
  fallback: HomeLayout = defaultLayout()
): HomeLayout {
  if (!raw) return fallback;
  try {
    const rows = JSON.parse(raw);
    if (
      Array.isArray(rows) &&
      rows.length <= cardIds.length &&
      rows.every(
        (row) => cardIds.includes(row?.id) && typeof row.wide === 'boolean'
      ) &&
      new Set(rows.map((row) => row.id)).size === rows.length
    )
      return rows.map(({ id, wide }) => ({ id, wide }));
  } catch {
    // Corrupt preferences should never prevent Home from opening.
  }
  return fallback;
}

export function editLayout(
  rows: HomeLayout,
  id: CardId,
  action: 'toggle' | 'resize' | 'up' | 'down',
  available: readonly CardId[] = cardIds,
  initial: HomeLayout = defaultLayout()
): HomeLayout {
  const index = rows.findIndex((row) => row.id === id);
  if (action === 'toggle')
    return index < 0
      ? [...rows, initial.find((row) => row.id === id) ?? { id, wide: false }]
      : rows.filter((row) => row.id !== id);
  const row = rows[index];
  if (!row) return rows;
  if (action === 'resize')
    return rows.map((item) =>
      item.id === id ? { id, wide: !row.wide } : item
    );
  const step = action === 'up' ? -1 : 1;
  for (let i = index + step; i >= 0 && i < rows.length; i += step) {
    const other = rows[i];
    if (!other || !available.includes(other.id)) continue;
    const next = [...rows];
    next[index] = other;
    next[i] = row;
    return next;
  }
  return rows;
}

type ProgressEntry = Pick<HabitEntry, 'id' | 'userId' | 'wsId' | 'trackerId'>;
export interface PersonalProgress {
  userId: string;
  workspaceId: string;
  /** Current entries after edits and undo, scoped to the displayed period. */
  entries: readonly ProgressEntry[];
  trackers: readonly {
    id: string;
    streak: Pick<HabitStreakSummary, 'currentStreak'>;
  }[];
}

// Count each visible entry once. Never award points for another member's logs.
export function gardenProgress(progress: PersonalProgress) {
  const trackers = new Set(progress.trackers.map(({ id }) => id));
  const entries = new Set(
    progress.entries
      .filter(
        (row) =>
          row.userId === progress.userId &&
          row.wsId === progress.workspaceId &&
          trackers.has(row.trackerId)
      )
      .map((row) => row.id)
  );
  const streak = progress.trackers.reduce(
    (best, item) => Math.max(best, item.streak.currentStreak),
    0
  );
  return { xp: entries.size * 10, blooms: Math.min(7, entries.size), streak };
}

export type Metric = 'water' | 'focus';

// Water is stored in mL and focus in whole seconds, including short sessions.
export interface DailyHabits {
  water: number;
  focus: number;
  undo?: Partial<Record<Metric, number>>;
}

export interface PrivateHabits {
  days: Record<string, DailyHabits>;
  startedAt: number | null;
}

export type HabitAction =
  | { type: 'water'; ml: 150 | 250 | 500 }
  | { type: 'start' | 'finish' | 'discard' }
  | { type: 'correct'; day: string; metric: Metric; value: number }
  | { type: 'undo'; day: string; metric: Metric };

export const emptyDay: DailyHabits = { water: 0, focus: 0 };
export const limits = { water: 99999, focus: 86400 };

export function localDay(now: number, daysAgo = 0) {
  const date = new Date(now);
  date.setDate(date.getDate() - daysAgo);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function clockText(seconds: number) {
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

export function validTotal(metric: Metric, value: number) {
  return Number.isInteger(value) && value >= 0 && value <= limits[metric];
}

export function readPrivateHabits(raw: string | null): PrivateHabits {
  if (raw === null) return { days: {}, startedAt: null };
  const parsed = JSON.parse(raw);
  const invalid = new Error('Invalid local habit state');
  const { days, startedAt } = parsed;
  if (
    !days ||
    typeof days !== 'object' ||
    Array.isArray(days) ||
    (startedAt !== null && (!Number.isSafeInteger(startedAt) || startedAt < 0))
  )
    throw invalid;
  for (const [day, totals] of Object.entries<DailyHabits>(days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !totals) throw invalid;
    for (const metric of ['water', 'focus'] as const) {
      const prior = totals.undo?.[metric];
      if (
        !validTotal(metric, totals[metric]) ||
        (prior !== undefined && !validTotal(metric, prior))
      )
        throw invalid;
    }
  }
  return { days, startedAt };
}

export function changePrivateHabits(
  state: PrivateHabits,
  action: HabitAction,
  now: number
): PrivateHabits | null {
  if (action.type === 'start') {
    return state.startedAt === null ? { ...state, startedAt: now } : null;
  }
  if (action.type === 'discard') return { ...state, startedAt: null };

  const today = localDay(now);
  const day = 'day' in action ? action.day : today;
  const first = localDay(now, 6);
  if (day < first || day > today) return null;
  const current = state.days[day] ?? emptyDay;
  const metric =
    'metric' in action
      ? action.metric
      : action.type === 'water'
        ? 'water'
        : 'focus';
  const undo = { ...current.undo };
  let value: number;
  if (action.type === 'undo') {
    const previous = undo[metric];
    if (previous === undefined) return null;
    value = previous;
    delete undo[metric];
  } else {
    undo[metric] = current[metric];
    if (action.type === 'water') value = current.water + action.ml;
    else if (action.type === 'correct') value = action.value;
    else {
      if (state.startedAt === null) return null;
      const elapsed = Math.floor((now - state.startedAt) / 1000);
      if (elapsed < 1) return null;
      value = current.focus + elapsed;
    }
  }
  if (!validTotal(metric, value)) return null;
  if (value === current[metric] && action.type === 'correct') return state;

  const days = Object.fromEntries(
    Object.entries(state.days).filter(([key]) => key >= first)
  );
  days[day] = { ...current, [metric]: value, undo };
  return { days, startedAt: action.type === 'finish' ? null : state.startedAt };
}

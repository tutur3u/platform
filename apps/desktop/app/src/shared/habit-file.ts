import { LIMIT } from './habit-plan.ts';
import {
  type Book,
  type Habit,
  type Kind,
  nameFrom,
  type Plan,
  planFrom,
  type Preset,
  presets,
  shiftDay,
  stepFrom,
} from './habits.ts';

/**
 * The book as the file keeps it. Older apps hand a whole habit to Home, so
 * whatever came later, and a new name for a usual habit, is kept beside the
 * habits. Older apps carry `plans` along unread.
 */
export type Stored = Book & { plans?: Record<string, unknown> };

const isUsual = (id: string): id is Preset => Object.hasOwn(presets, id);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isDay = (day: unknown): day is string =>
  typeof day === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(day) &&
  shiftDay(day, 0) === day;

/** A plan as edits write it. A weekday that is there twice would count as two days off. */
function checkPlan(kind: Kind, plan: Plan) {
  const { rest = [] } = planFrom(kind, plan);
  if (rest.length !== (plan.rest?.length ?? 0)) throw new Error('Repeated day');
}

/** Whether an edit could have written this. */
function isSound({
  id,
  name,
  kind,
  step,
  was = [],
  pauses = [],
  ...plan
}: Habit) {
  try {
    if (!['check', 'count', 'time', 'rating'].includes(kind)) return false;
    if (isUsual(id) && presets[id].kind !== kind) return false;
    checkPlan(kind, plan);
    stepFrom(kind, step);
    if (!nameFrom(name) && !isUsual(id)) return false;
    if (!Array.isArray(was) || was.length > LIMIT) return false;
    if (!Array.isArray(pauses) || pauses.length > LIMIT) return false;
    return (
      was.every((earlier, index) => {
        checkPlan(kind, earlier);
        const before = was[index - 1];
        return (
          isDay(earlier.until) && (!before || before.until < earlier.until)
        );
      }) &&
      pauses.every(
        ({ from, to }, index) =>
          isDay(from) &&
          (to === undefined
            ? index === pauses.length - 1
            : isDay(to) && from < to)
      )
    );
  } catch {
    return false;
  }
}

/**
 * A habit with impossible values keeps its entries but earns nothing, and what
 * was in the file is written back as it was. Without a readable list each habit
 * has the plan that older apps know, and the plan of no habit is left out.
 */
export function fromFile({ plans: list, ...book }: Stored): Book {
  const plans = isRecord(list) ? list : {};
  return {
    ...book,
    habits: book.habits.map((kept) => {
      const plan = Object.hasOwn(plans, kept.id) ? plans[kept.id] : undefined;
      // Only this reader says that something is damaged, never the file.
      const isPlan =
        (plan === undefined || (isRecord(plan) && !('damaged' in plan))) &&
        !('damaged' in kept);
      const habit: Habit = { ...(isPlan ? plan : {}), ...kept };
      if (isPlan && isSound(habit)) return habit;
      const { id, step } = kept;
      const kind = isUsual(id) ? presets[id].kind : kept.kind;
      const name = typeof kept.name === 'string' ? kept.name : undefined;
      return { id, name, kind, step, goal: 1, damaged: { kept, plan } };
    }),
  };
}

export function toFile(book: Book): Stored {
  const plans: [string, unknown][] = [];
  const habits = book.habits.map((habit): Habit => {
    if (habit.damaged) {
      const { kept, plan } = habit.damaged;
      if (plan !== undefined) plans.push([habit.id, plan]);
      return kept as Habit;
    }
    const { id, name, kind, step, goal, ...later } = habit;
    const plan = isUsual(id) ? { name, ...later } : later;
    if (Object.values(plan).some((value) => value !== undefined))
      plans.push([id, plan]);
    return isUsual(id)
      ? { id, kind, step, goal }
      : { id, name, kind, step, goal };
  });
  return {
    ...book,
    habits,
    plans: plans.length ? Object.fromEntries(plans) : undefined,
  };
}

import { isoDate } from '../../../../../src/page/dates';
import { ask, type Counts, MOST, type Place, type TaskRow } from './calls';

export type Unclear = Pick<TaskRow, 'id' | 'name' | 'completed' | 'end'> & {
  /** The one there is finished already. */
  isDoneThere: boolean;
};
/** What a move of the tasks on this Mac would do. Nothing is changed. */
export interface Compared {
  /** Open tasks that aren't there yet. */
  goes: number;
  /** The very same task is there already, because it was moved before. */
  there: number;
  /** One there has the same name and due date. Only a person can say more. */
  unclear: Unclear[];
  /** Open tasks with subtasks, and those subtasks. They stay for now. */
  family: number;
  /** Finished tasks stay for now. */
  done: number;
  /** One side has more than was read, so the numbers are only of what was. */
  isPart: boolean;
  /** The rest of the workspace is still on its way. */
  isLoading: boolean;
}
type Side = {
  open: readonly TaskRow[];
  done: readonly TaskRow[];
  counts: Counts;
};

const keyOf = ({ name, end }: Pick<TaskRow, 'name' | 'end'>) =>
  `${end === null ? '' : isoDate(new Date(end))} ${name
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()}`;

/** Each task there stands for one on this Mac at most. */
export function compare(mac: Side, there: Side): Compared {
  const mine = new Set([...mac.open, ...mac.done].map(({ id }) => id));
  const all = [...there.open, ...there.done];
  const known = new Set(all.map(({ id }) => id));
  const others = Map.groupBy(
    // An open one is the better match, and it stands first.
    all.filter(({ id }) => !mine.has(id)),
    keyOf
  );
  const hasFamily = ({ parent, subtasks }: TaskRow) =>
    Boolean(parent) || Boolean(subtasks);
  const own = mac.open.filter((task) => !hasFamily(task));
  const left = own.filter(({ id }) => !known.has(id));
  const unclear = left.flatMap((task): Unclear[] => {
    const match = others.get(keyOf(task))?.shift();
    if (!match) return [];
    const { id, name, completed, end } = task;
    return [
      { id, name, completed, end, isDoneThere: match.completed !== null },
    ];
  });
  const { open, done, counts } = there;
  const isCut =
    (counts.isPart === true && !counts.isLoading) ||
    counts.open > open.length ||
    (counts.done === undefined
      ? done.length >= MOST
      : counts.done > done.length);
  return {
    goes: left.length - unclear.length,
    there: own.length - left.length,
    unclear,
    family: mac.open.length - own.length,
    done: mac.counts.done ?? mac.done.length,
    isPart: isCut || mac.counts.open > mac.open.length,
    isLoading: counts.isLoading === true,
  };
}

async function sideOf(place: Place): Promise<Side> {
  const [open, done] = await Promise.all([
    ask<TaskRow[]>(place, 'tasks', { show: 'open' }),
    ask<TaskRow[]>(place, 'tasks', { show: 'done' }),
  ]);
  // Only now: a workspace first gives a part, and counts it as if it were all.
  return { open, done, counts: await ask<Counts>(place, 'counts') };
}
/** Only reads: this Mac, and what this page has of the workspace. */
export const compared = async (place: Place): Promise<Compared> =>
  compare(await sideOf(null), await sideOf(place));

import {
  SIDE_LIMITS,
  type SideList,
  type SideRow,
} from '../shared/side/list.ts';
import type { ListRow } from './api.ts';
import { hueOf } from './panel.ts';
import type { Text } from './text.ts';

/** What Tasks shows: one of these, or the ID of a list. */
const FIXED = ['open', 'done', 'trash', 'new'];
export const isFixed = (at: string): boolean => FIXED.includes(at);

type InSide = {
  /** Null until they were read. */
  lists: ListRow[] | null;
  counts: { open: number; done: number };
  /** What the page shows now. */
  at: string;
};

/** The app's own "Done" list holds nothing here: a done task stays put. */
export const shownLists = (lists: ListRow[], at: string): ListRow[] =>
  lists.filter(
    ({ id, status, open }) =>
      (status !== 'done' && status !== 'closed') || open > 0 || id === at
  );

/** The lists of Tasks, as the sidebar of the window shows them. */
export function tasksSide({ lists, counts, at }: InSide, t: Text): SideList {
  const counted = (count: number, what: string) =>
    count > 0 ? { shown: String(count), said: `${what}: ${count}` } : undefined;
  const visible = shownLists(lists ?? [], at);
  const limited = visible.slice(0, SIDE_LIMITS.rows - 4);
  const chosen = visible.find(({ id }) => id === at);
  if (chosen && !limited.includes(chosen)) limited[limited.length - 1] = chosen;
  const rows = limited.map(({ id, name, colour, open }): SideRow => ({
    id,
    text: name,
    colour: hueOf(colour),
    end: counted(open, t.openTasks),
    menu: 'list',
  }));
  return {
    app: 'tasks',
    name: t.tasks,
    create: { id: 'add', text: t.addTask },
    isLoading: lists === null,
    selected: lists ? at : undefined,
    hint: limited.length < visible.length ? t.someLists : undefined,
    groups:
      lists === null
        ? []
        : [
            {
              id: 'all',
              rows: [
                {
                  id: 'open',
                  text: t.allOpen,
                  icon: 'tasks',
                  end: counted(counts.open, t.openTasks),
                },
                {
                  id: 'done',
                  text: t.done,
                  icon: 'check',
                  end: counted(counts.done, t.done),
                },
              ],
            },
            {
              id: 'lists',
              text: t.lists,
              rows: [...rows, { id: 'new', text: t.newList, icon: 'plus' }],
            },
            {
              id: 'last',
              rows: [{ id: 'trash', text: t.trash, icon: 'trash' }],
            },
          ],
    menus: {
      list: [
        { id: 'rename', text: t.rename },
        { id: 'delete', text: t.deleteList, isDanger: true, isDelete: true },
      ],
    },
  };
}

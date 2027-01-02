import { type Calls, idOf, numberOf, Refused, typedOf } from './call-parts.ts';
import {
  finishAll,
  hasSubtasks,
  MOST_PARENTS,
  openAgain,
  openBelow,
  putBelow,
  subtasksOf,
  tasksFor,
} from './subtasks.ts';
import { search } from './search.ts';

/** What the page asks about tasks below others. */
export const SUBTASK_CALLS: Calls = {
  subtasks: {
    fields: ['of'],
    run({ store }, _app, { of }) {
      if (!Array.isArray(of) || of.length > MOST_PARENTS) throw new Refused();
      const parents = of.map(idOf);
      return store ? subtasksOf(store, parents) : [];
    },
  },
  /** Before the first one, the page says what it means for older versions. */
  hasSubtasks: {
    fields: [],
    run: ({ store }) => store !== null && hasSubtasks(store),
  },
  openBelow: {
    fields: ['id'],
    run: ({ store }, _app, { id }) => (store ? openBelow(store, idOf(id)) : 0),
  },
  /** Tasks to choose from. Null: another search has begun since. */
  tasksFor: {
    fields: ['id', 'as', 'typed'],
    async run({ store }, _app, given) {
      const id = given.id === null ? null : idOf(given.id);
      const typed = typedOf(given.typed);
      const { as } = given;
      if (as !== 'parent' && as !== 'child') throw new Refused();
      if (!store) return [];
      if (typed.trim() === '') return tasksFor(store, id, as);
      const found = await search(store, typed, 'task', 'pick');
      return (
        found &&
        tasksFor(
          store,
          id,
          as,
          found.map((one) => one.id)
        )
      );
    },
  },
  /** `parent`: null makes it a task of its own. Answers where it was. */
  putBelow: {
    fields: ['id', 'parent'],
    may: ['position'],
    async run(mac, _app, given) {
      const id = idOf(given.id);
      const parent = given.parent === null ? null : idOf(given.parent);
      const position =
        given.position === undefined ? undefined : numberOf(given.position);
      if (position !== undefined && (position < 0 || !parent))
        throw new Refused();
      const store = await mac.storeToWrite();
      const isFirst = parent !== null && !hasSubtasks(store);
      return { before: putBelow(store, id, parent, position), isFirst };
    },
  },
  finishAll: {
    fields: ['id'],
    async run(mac, _app, { id }) {
      const which = idOf(id);
      return finishAll(await mac.storeToWrite(), which);
    },
  },
  openAgain: {
    fields: ['id', 'at'],
    async run(mac, _app, { id, at }) {
      const [which, moment] = [idOf(id), numberOf(at)];
      openAgain(await mac.storeToWrite(), which, moment);
    },
  },
};

import type { Fields, Value } from '../../../shared/places/contract.ts';
import { plainText } from '../../synced/plain.ts';
import {
  type AskRoute,
  isPart,
  isUuid,
  type Loaded,
  NotValid,
  type PlaceApp,
} from '../app.ts';
import { TooLarge } from '../../account-web.ts';
import { NoWord, Said } from '../ask.ts';
import { fleetActivity } from './fleet-activity.ts';
import { fleetFields, fleetTask } from './task-fleet.ts';

/**
 * Tasks of a workspace, by the routes that the website itself uses. This is the
 * example for the other apps: routes, lists and kinds, and nothing else.
 */
const BASE = '/api/v1/workspaces/:workspace';
const PRIORITIES = ['low', 'normal', 'high', 'critical'];
const DONE = ['done', 'closed'];
const OPEN = ['not_started', 'active', 'review'];

type Given = Record<string, unknown>;
const object = (value: unknown): Given => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new NoWord('An answer in another form');
  return value as Given;
};
const objects = (value: unknown): Given[] => {
  if (!Array.isArray(value)) throw new NoWord('An answer in another form');
  return value.map(object);
};
const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';
/** The same moment is always written the same way. */
const moment = (value: unknown): string | null => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
};

type List = {
  id: string;
  board: string;
  name: string;
  status: string;
  colour: string;
};
async function boardsOf(ask: AskRoute) {
  const { boards } = object(await ask('boards'));
  return objects(boards).map((board) => {
    const id = text(board.id);
    const lists = objects(board.task_lists)
      .filter(({ deleted }) => deleted !== true)
      .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
      .map((one): List => ({
        ...{ id: text(one.id), board: id },
        ...{ name: text(one.name), status: text(one.status) },
        colour: text(one.color),
      }));
    return { id, name: text(board.name), lists };
  });
}

/** The parts of a board that a page can ask for alone. Together they are all. */
const PARTS: Record<string, Fields> = {
  open: { completed: 'exclude', closed: 'exclude' },
  completed: { completed: 'only' },
  closed: { completed: 'exclude', closed: 'only' },
};
/** Rows for a list, without their long texts. Later websites know this view. */
const VIEW = { view: 'list', includeCount: 'true', limit: '1000' };
/** A website without that view gives no more than this at once. */
const AT_ONCE = 200;
/** It may lose a few of them on the way, so this counts as full there. */
const NEARLY = 150;
const SMALLER = 50;
/** Many can't be read at once, so the page asks for less. */
const ONE_BY_ONE = 'one-by-one';

/** Where the next tasks begin: at the last one of these. Null: these are all. */
function nextOf({ view, count, tasks }: Given, start: number): string | null {
  const { length } = objects(tasks);
  if (view !== 'list')
    return length >= NEARLY ? String(start + AT_ONCE - 1) : null;
  // Only this number says whether there are more, and never a short answer.
  if (typeof count !== 'number')
    throw new NoWord('Nobody knows whether this is all');
  if (start + length >= count) return null;
  // Behind the first one, an answer has to bring at least one that is new.
  if (length < 2) throw new NoWord('Tasks are missing');
  return String(start + length - 1);
}

function taskOf(row: Given, personal = false): Loaded {
  const list = object(row.task_lists ?? {});
  const description = plainText(
    typeof row.description === 'string' ? row.description : null
  );
  return {
    id: text(row.id),
    fields: {
      name: text(row.name),
      ...(personal && fleetFields(row)),
      description: description.text,
      board: text(row.board_id),
      list: text(row.list_id),
      priority: typeof row.priority === 'string' ? row.priority : null,
      start: moment(row.start_date),
      end: moment(row.end_date),
      estimate:
        typeof row.estimation_points === 'number'
          ? row.estimation_points
          : null,
      // The list says it, and so does the website.
      done:
        DONE.includes(text(row.list_status ?? list.status)) ||
        Boolean(row.completed_at ?? row.closed_at),
      finished: moment(row.completed_at ?? row.closed_at),
    },
    locked: {
      board: 'not-yet',
      finished: 'not-yet',
      ...(!description.isPlain && { description: 'formatted' as const }),
    },
    inTrash: Boolean(row.deleted_at),
  };
}

const NAMES: Record<string, string> = {
  ...{ name: 'name', priority: 'priority', list: 'list_id' },
  ...{ start: 'start_date', end: 'end_date', estimate: 'estimation_points' },
};
/** In the words of the website. `done` has none: the list says it. */
function sentOf(fields: Fields): Given {
  const sent: Given = {};
  for (const [name, value] of Object.entries(fields)) {
    const own = NAMES[name];
    if (own) sent[own] = value;
    if (name === 'description') sent.description = String(value) || null;
  }
  return sent;
}

/** Where a task goes when it is ticked, or no longer is. */
async function listFor(ask: AskRoute, board: unknown, isDone: boolean) {
  const lists = (await boardsOf(ask)).find(({ id }) => id === board)?.lists;
  const found = (isDone ? DONE : OPEN)
    .map((status) => lists?.find((one) => one.status === status)?.id)
    .find((id) => id !== undefined);
  if (!found) throw new NotValid('done');
  return found;
}

const isTrimmed = (value: unknown): boolean =>
  typeof value === 'string' && value.trim() === value;

function check(fields: Fields, act: 'add' | 'change'): void {
  const known = ['description', 'done', ...Object.keys(NAMES)];
  for (const [name, value] of Object.entries(fields)) {
    if (!known.includes(name)) throw new NotValid(name);
    const isRight = {
      name: () => isTrimmed(value) && value !== '',
      description: () => isTrimmed(value),
      list: () => isUuid(value),
      priority: () => value === null || PRIORITIES.includes(String(value)),
      start: () => value === null || value === moment(value),
      end: () => value === null || value === moment(value),
      estimate: () =>
        value === null || (isPart('count', value) && Number(value) <= 8),
      done: () => typeof value === 'boolean' && act === 'change',
    }[name];
    if (!isRight?.()) throw new NotValid(name);
  }
  // The list and the tick would each want their own.
  if (Object.hasOwn(fields, 'done') && Object.hasOwn(fields, 'list'))
    throw new NotValid('done');
  if (act === 'add')
    for (const name of ['name', 'list'])
      if (!Object.hasOwn(fields, name)) throw new NotValid(name);
}

export const tasks: PlaceApp = {
  app: 'tasks',
  routes: {
    fleetActivity: {
      method: 'GET',
      on: 'web',
      path: `${BASE}/mastermind/fleet`,
      isShared: true,
    },
    boards: {
      ...{ method: 'GET', on: 'tasks', path: `${BASE}/boards-with-lists` },
      isShared: true,
    },
    page: {
      ...{ method: 'GET', on: 'tasks', path: `${BASE}/tasks` },
      query: {
        ...{ boardId: 'id', cursor: 'cursor' },
        ...{ includeDeleted: ['only', 'none'], sourceScope: ['current_board'] },
        includeRelationshipSummary: ['false'],
        ...{ completed: ['exclude', 'only'], closed: ['exclude', 'only'] },
        ...{ view: ['list'], includeCount: ['true'], offset: 'count' },
        limit: [VIEW.limit, String(SMALLER)],
        sortBy: ['created-date-asc'],
      },
    },
    task: {
      ...{ method: 'GET', on: 'tasks', path: `${BASE}/tasks/:task` },
      parts: { task: 'id' },
    },
    add: { method: 'POST', on: 'tasks', path: `${BASE}/tasks` },
    change: {
      ...{ method: 'PUT', on: 'tasks', path: `${BASE}/tasks/:task` },
      parts: { task: 'id' },
    },
  },
  lists: {
    fleetActivity,
    fleetTask,
    boards: {
      given: {},
      async run(ask) {
        const boards = await boardsOf(ask);
        const rows = boards.map(({ id, name }) => ({
          ...{ kind: 'board', id, fields: { name } },
        }));
        return { rows, next: null };
      },
    },
    lists: {
      given: { board: 'id' },
      async run(ask, { board }) {
        const boards = await boardsOf(ask);
        const lists = boards
          .filter(({ id }) => board === null || id === board)
          .flatMap((one) => one.lists);
        const rows = lists.map(({ id, ...fields }) => ({
          ...{ kind: 'list', id, fields },
        }));
        return { rows, next: null };
      },
    },
    /** Of one board, those in the trash apart. In parts, by `next`. */
    tasks: {
      given: { board: 'id', trash: ['only', 'none'], next: 'cursor' },
      async run(ask, { board, trash, next }) {
        if (typeof board !== 'string') throw new NotValid('board');
        const wanted = {
          ...{ boardId: board, cursor: next ?? 'start' },
          ...{ includeDeleted: trash ?? 'none' },
          includeRelationshipSummary: 'false',
        };
        const scoped = { ...wanted, sourceScope: 'current_board' };
        const answer = object(
          await ask('page', scoped).catch((error) => {
            // A guest of the board gets it only without this word. For a member
            // it keeps the tasks of other workspaces out.
            if (!(error instanceof Said) || error.status !== 403) throw error;
            return ask('page', wanted);
          })
        );
        const { nextCursor } = answer;
        if (nextCursor !== null && typeof nextCursor !== 'string')
          throw new NoWord('Nobody knows whether this is all');
        const rows = objects(answer.tasks).map((row) => ({
          ...{
            kind: 'task',
            ...taskOf(row, ask.isPersonal && trash === 'none'),
          },
          inTrash: trash === 'only',
        }));
        return { rows, next: nextCursor };
      },
    },
    /**
     * Many tasks of one part of a board, or of all of them at once if `board`
     * is null. They are for a list, so they come without their long text. The
     * next ones share exactly one with these. Whoever finds none or more of
     * them knows that something changed in between. `next`: where they begin,
     * or null if the website has no more.
     */
    some: {
      given: { board: 'id', part: Object.keys(PARTS), from: 'count' },
      async run(ask, { board, part, from }) {
        const chosen = PARTS[String(part)];
        if (!chosen) throw new NotValid('part');
        const start = Number(from ?? 0);
        const read = async (offset: number, how: Fields) => {
          const answer = object(
            await ask('page', {
              ...{ boardId: board ?? null, includeDeleted: 'none', ...chosen },
              sourceScope: 'current_board',
              includeRelationshipSummary: 'false',
              // Any other order could change while the parts are read.
              ...{ ...how, offset, sortBy: 'created-date-asc' },
            })
          );
          return { rows: objects(answer.tasks), next: nextOf(answer, offset) };
        };
        const found = await read(start, VIEW).catch(async (error) => {
          // The website refuses this to a guest of a single board.
          if (error instanceof Said && error.status === 403) return null;
          // Long texts come along, although nobody wants them here.
          if (!(error instanceof TooLarge)) throw error;
          const steps = [0, 1, 2, 3].map((n) =>
            read(start + n * SMALLER, { limit: String(SMALLER) })
          );
          const rows = (await Promise.all(steps)).flatMap((one) => one.rows);
          return { rows, next: nextOf({ tasks: rows }, start) };
        });
        if (!found) return { rows: [], next: ONE_BY_ONE };
        const rows = found.rows.map(({ description: _long, ...row }) => {
          const { fields, locked, ...task } = taskOf(
            row,
            ask.isPersonal && part === 'open'
          );
          const { description: _none, ...short } = fields;
          return {
            kind: 'task',
            ...task,
            fields: short,
            locked,
            inTrash: false,
          };
        });
        return { rows, next: found.next };
      },
    },
  },
  kinds: {
    board: { notices: 'app', load: loadFrom((all) => all) },
    list: {
      notices: 'app',
      load: loadFrom((all) => all.flatMap(({ lists }) => lists)),
    },
    task: {
      notices: 'app',
      together: [
        ['start', 'end'],
        ['list', 'done'],
      ],
      check,
      async load(ask, id) {
        const { task, taskWsId } = object(await ask('task', { task: id }));
        if (taskWsId !== ask.workspace)
          throw new NoWord('An answer about another workspace');
        return taskOf(object(task));
      },
      async add(ask, { list, ...fields }) {
        const { list_id: _none, ...sent } = sentOf(fields);
        const body = { ...sent, listId: list };
        const { task } = object(await ask('add', {}, body));
        return text(object(task).id);
      },
      async change(ask, now, { done, ...fields }) {
        const sent = sentOf(fields);
        const { board } = now.fields;
        // To another board is a move of its own, and not here yet.
        if (fields.list !== undefined) {
          const own = (await boardsOf(ask)).find(({ id }) => id === board);
          if (!own?.lists.some(({ id }) => id === fields.list))
            throw new NotValid('list');
        }
        if (done !== undefined)
          sent.list_id = await listFor(ask, board, done === true);
        await ask('change', { task: now.id }, sent);
      },
      async remove(ask, { id }) {
        await ask('change', { task: id }, { deleted: true });
      },
      async bringBack(ask, { id }) {
        await ask('change', { task: id }, { deleted: false });
      },
    },
  },
};

/** The website has no route for one of them, so all of them are read. */
function loadFrom(
  pick: (
    boards: Awaited<ReturnType<typeof boardsOf>>
  ) => ({ id: string; name: string } & Partial<List>)[]
) {
  return async (ask: AskRoute, id: string): Promise<Loaded | null> => {
    const found = pick(await boardsOf(ask)).find((one) => one.id === id);
    if (!found) return null;
    const { name, board, status, colour } = found;
    const fields: Record<string, Value> = { name };
    if (board !== undefined) {
      fields.board = board;
      fields.status = status ?? '';
      fields.colour = colour ?? '';
    }
    return { id, fields };
  };
}

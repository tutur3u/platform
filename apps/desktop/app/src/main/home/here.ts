import { randomUUID } from 'node:crypto';
import { dayOf, fromIso, isoDate } from '../../page/dates.ts';
import {
  type HomeEvent,
  type HomePart,
  type HomeState,
  type HomeTask,
  MOST_TASKS,
} from '../../shared/home.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import { choicesNow } from '../choices/now.ts';
import { type OwnTable, storeTable } from '../pages/own-calls.ts';
import type { Page } from '../pages/bridge.ts';
import type { Notes } from '../this-mac/notes.ts';
import type { ListedEvent, ListedTask, ListRow } from '../../page/api.ts';
import type { ThisMac } from '../this-mac/this-mac.ts';

export type Planner = { thisMac: ThisMac; notes: Notes };

const FAILED: OwnAnswer = { ok: false, why: 'failed' };
const MOST_EVENTS = 100;

/** A task may belong to another one. The planner says so only if it does. */
type Row = ListedTask & {
  parentName?: string | null;
  subtasks?: number;
  subtasksDone?: number;
};

const known = <From, To>(
  answer: OwnAnswer,
  total: (rows: From[]) => number,
  show: (rows: From[]) => To[]
): HomePart<To> =>
  answer.ok && Array.isArray(answer.value)
    ? {
        status: 'known',
        rows: show(answer.value),
        total: total(answer.value),
        isOld: false,
      }
    : { status: 'failed' };

/** An event all day lasts from midnight to midnight. */
function eventOf({ id, title, colour, ...event }: ListedEvent): HomeEvent {
  const start = event.first ? fromIso(event.first) : new Date(event.start ?? 0);
  const end = event.first
    ? dayOf(fromIso(event.last ?? event.first), 1)
    : new Date(event.end ?? 0);
  return {
    ...{ key: id, title, colour: colour.toLowerCase() },
    ...{ start: start.toISOString(), end: end.toISOString() },
  };
}

/**
 * Home of this Mac: the page of the account, with what the planner here holds.
 * It asks no account, and nothing that it answers with leaves this Mac.
 */
export class HereHome {
  readonly #planner: () => Planner | null;
  readonly #now: () => number;
  /** The calls of the planner that is open. They count how often they are asked. */
  #calls: { of: ThisMac; table: OwnTable } | null = null;
  /** For the layout and the cards, as in an account. */
  session: string = randomUUID();

  constructor(planner: () => Planner | null, now = Date.now) {
    this.#planner = planner;
    this.#now = now;
  }

  /** Whatever a page knows of it counts no longer. */
  renew(): void {
    this.session = randomUUID();
  }

  /** One of the calls that every page of this Mac's planner has. */
  async ask(
    name: string,
    value: object = {},
    isCurrent: () => boolean = () => true
  ): Promise<OwnAnswer> {
    const planner = this.#planner();
    if (!planner) return FAILED;
    const { thisMac } = planner;
    if (this.#calls?.of !== thisMac)
      this.#calls = { of: thisMac, table: storeTable(thisMac) };
    return this.#calls.table.run(name, value, isCurrent, {} as Page);
  }

  async state(signedIn: boolean, hasChat: boolean): Promise<HomeState> {
    const { session } = this;
    const today = dayOf(new Date(this.#now()));
    const day = isoDate(today);
    const [events, tasks, counts, lists, choices] = await Promise.all([
      this.ask('events', {
        ...{ from: today.getTime(), to: dayOf(today, 1).getTime() },
        ...{ first: day, last: day },
      }),
      this.ask('tasks', { show: 'open' }),
      this.ask('counts'),
      this.ask('lists'),
      choicesNow(),
    ]);
    const all = lists.ok ? (lists.value as ListRow[]) : [];
    const listOf = ({ list }: Row) => all.find(({ id }) => id === list);
    /** A task that waits for a review shows its date only if somebody wants it. */
    const dueOf = (task: Row) =>
      task.end === null ||
      (listOf(task)?.status === 'review' &&
        choices['tasks.reviewDates'] !== 'yes')
        ? null
        : new Date(task.end).toISOString();
    const open = counts.ok ? (counts.value as { open: number }).open : null;
    return {
      ...{ layoutSession: session, person: '', workspace: '', unread: null },
      agenda: known<ListedEvent, HomeEvent>(
        events,
        (rows) => rows.length,
        (rows) =>
          rows
            .map(eventOf)
            .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
            .slice(0, MOST_EVENTS)
      ),
      // Without its list, a task could look like one that it is not.
      tasks: known<Row, HomeTask>(
        lists.ok ? tasks : FAILED,
        (rows) => open ?? rows.length,
        (rows) =>
          rows.slice(0, MOST_TASKS).map((task) => ({
            ...{ key: task.id, name: task.name, workspace: '', canTick: true },
            due: dueOf(task),
            board: listOf(task)?.name ?? '',
            priority: task.priority,
            ...(task.parentName && { partOf: task.parentName }),
            ...(task.subtasks && {
              subtasks: { done: task.subtasksDone ?? 0, all: task.subtasks },
            }),
          }))
      ),
      // The chats of an account stay with the account.
      recent: { status: 'elsewhere' },
      here: {
        ...{ signedIn, hasChat, choices },
        lists: all.map(({ id, name, status }) => ({ id, name, status })),
        note: this.#planner()?.notes.current(signedIn) ?? null,
      },
    };
  }

  closeNote(signedIn: boolean): void {
    this.#planner()?.notes.close(signedIn);
  }
}

import { queryOptions } from '@tanstack/react-query';
import type { LocalChoices } from '../../../../../src/shared/choices/calls';
import { call } from '../../this-mac';
import type { Fleet } from './fleet';

export type Why =
  | 'not-allowed'
  /** The app refuses the ID: the entry is in the trash, or gone for good. */
  | 'deleted'
  | 'full'
  | 'disk-full'
  | 'keychain'
  | 'changed'
  /** Sent, but the answer got lost. It may be done already. */
  | 'unknown'
  /** These four are only for a workspace. */
  | 'offline'
  | 'sign-in'
  | 'no-access'
  | 'stopped'
  | 'failed';
/** Why the app did not do it, in its own words. */
export class NotDone extends Error {
  constructor(
    readonly why: Why,
    /** Which value the app did not take, if it said so. */
    readonly field?: string
  ) {
    super(why);
  }
}

export type Priority = 'critical' | 'high' | 'normal' | 'low';
/** What a person can change of a task. */
export interface TaskFields {
  name: string;
  description: string;
  /** The ID of its list. */
  list: string;
  priority: Priority | null;
  start: number | null;
  end: number | null;
}
export interface Task extends TaskFields {
  /** Present only on tasks from a workspace board. */
  fleet?: Fleet;
  id: string;
  completed: number | null;
  /** Set while it is in the trash. */
  deleted_at: number | null;
}
/** What it is a part of, if anything. Only tasks of this Mac say so. */
export interface Family {
  parent?: string | null;
  parentName?: string | null;
}
/** A row of a list. The long text is read only when the task is opened. */
export type TaskRow = Omit<Task, 'description' | 'deleted_at'> &
  Family & {
    /** How many are right below it, and how many of those are done. */
    subtasks?: number;
    subtasksDone?: number;
  };
export interface List {
  id: string;
  name: string;
  status: string;
  colour: string;
  /** How many open tasks it has. */
  open: number;
  /** Its board, in a workspace with more than one. */
  board?: { id: string; name: string };
  /** There are more tasks in it than were read. */
  isPart?: boolean;
}
export interface Counts {
  open: number;
  /** Undefined: nobody has counted them yet. */
  done?: number;
  /** There are more tasks than were read. */
  isPart?: boolean;
  /** The first ones are here, and the others are on their way. */
  isLoading?: boolean;
}
export interface TrashRow {
  kind: 'task' | 'list';
  id: string;
  name: string;
  deleted_at: number;
}
export interface Trash {
  rows: TrashRow[];
  /** There is more in it than was read. */
  isPart: boolean;
}

/**
 * Where the tasks of this page live. Null is this Mac. Each other one was added
 * with who answers for it, and an entry is saved there or nowhere.
 */
export type Place = string | null;

/** Answers for a workspace what the app answers for this Mac. */
export interface Asker {
  ask(name: string, value: object): Promise<unknown>;
  /**
   * What was read before counts no more. Without a click, one that took many
   * questions stays for a while.
   */
  renew(isClick: boolean): void;
}
const askers = new Map<string, Asker>();
/** Gives back how to remove it. Nobody answers for the place after that. */
export function addPlace(place: string, asker: Asker): () => void {
  askers.set(place, asker);
  return () => {
    askers.delete(place);
  };
}
export const renew = (place: Place, isClick = false): void => {
  if (place !== null) askers.get(place)?.renew(isClick);
};

/** The app answers with this many at most. */
export const MOST = 2_000;

export async function ask<Value>(
  place: Place,
  name: string,
  value: object = {}
): Promise<Value> {
  if (place !== null) {
    const asker = askers.get(place);
    if (!asker) throw new NotDone('failed');
    return (await asker.ask(name, value)) as Value;
  }
  const answer = await call(name, value, 'unknown');
  if (answer.ok) return answer.value as Value;
  const field = 'field' in answer ? answer.field : undefined;
  const isGone = answer.why === 'not-allowed' && field === 'id';
  throw new NotDone(isGone ? 'deleted' : answer.why, field);
}

/** A snapshot is requested on opening or an explicit refresh, never on task news. */
export const activityKey = (place: Place) => ['own-fleet-activity', place] as const;
export const tasksKey = ['this-mac', 'own-tasks'] as const;
/** While the app is locked it answers nothing. The page asks again until it does, and a website less often. */
const whileRefused =
  (place: Place) =>
  ({ state }: { state: { status: string } }) =>
    state.status === 'error' && (place === null ? 5_000 : 60_000);

export const listsQuery = (place: Place) =>
  queryOptions({
    queryKey: [...tasksKey, place, 'lists'],
    refetchInterval: whileRefused(place),
    queryFn: () => ask<List[]>(place, 'lists'),
  });
export const countsQuery = (place: Place) =>
  queryOptions({
    queryKey: [...tasksKey, place, 'counts'],
    refetchInterval: whileRefused(place),
    queryFn: () => ask<Counts>(place, 'counts'),
  });
/** `show`: "open", "done" or the ID of a list. */
export const rowsQuery = (place: Place, show: string) =>
  queryOptions({
    queryKey: [...tasksKey, place, 'rows', show],
    enabled: show !== 'trash',
    refetchInterval: whileRefused(place),
    queryFn: () => ask<TaskRow[]>(place, 'tasks', { show }),
  });
/** Only tasks and lists. The whole trash holds entries of other apps too. */
export const trashQuery = (place: Place, isShown: boolean) =>
  queryOptions({
    queryKey: [...tasksKey, place, 'trash'],
    enabled: isShown,
    refetchInterval: whileRefused(place),
    queryFn: async (): Promise<Trash> => {
      const trash = await ask<TrashRow[] | Trash>(place, 'taskTrash');
      return Array.isArray(trash) ? { rows: trash, isPart: false } : trash;
    },
  });

/** Null if it is in the trash or gone. */
export async function readTask(
  place: Place,
  id: string
): Promise<(Task & Family) | null> {
  const task = await ask<(Task & Family) | null>(place, 'read', { kind: 'task', id });
  return task?.deleted_at === null ? task : null;
}

/** Without a list, a subtask goes to the one of its task. */
export type NewFields = Omit<TaskFields, 'list'> & { list: string | null };
/** What was added. */
export type Added = Task & {
  /** The first subtask of all. From now on, older versions can't open the planner. */
  isFirst?: boolean;
};
/** The page chooses the ID, so nothing is added twice when an answer got lost. */
export const addTask = (
  place: Place,
  id: string,
  fields: NewFields,
  /** The ID of the task that it is a part of. */
  parent: string | null = null
) =>
  ask<Added>(place, 'add', {
    ...{ kind: 'task', id, ...(parent !== null && { parent }) },
    fields: { ...fields, completed: null },
  });
export const changeTask = (
  place: Place,
  id: string,
  fields: Partial<TaskFields>
) => ask<Task>(place, 'change', { kind: 'task', id, fields });
export const setDone = (place: Place, id: string, done: boolean) =>
  ask<unknown>(place, 'done', { id, done });

/** The app answers for this many tasks at once. */
export const MOST_UNFOLDED = 500;
/** The subtasks right below each of these. Only this Mac has any. */
export const subtasksQuery = (place: Place, of: readonly string[]) =>
  queryOptions({
    queryKey: [...tasksKey, place, 'subtasks', of],
    enabled: place === null && of.length > 0,
    refetchInterval: whileRefused(place),
    queryFn: () => ask<TaskRow[]>(place, 'subtasks', { of }),
  });
/** Whether this Mac has had a subtask. The first one closes the planner to older versions. */
export const hasSubtasksQuery = queryOptions({
  queryKey: [...tasksKey, null, 'hasSubtasks'],
  queryFn: () => ask<boolean>(null, 'hasSubtasks', {}),
});
/** What a task is a part of now. */
export const familyQuery = (place: Place, id: string) =>
  queryOptions({
    queryKey: [...tasksKey, place, 'family', id],
    enabled: place === null,
    refetchInterval: whileRefused(place),
    queryFn: () => readTask(place, id),
  });
/** How many below it, on any level, are still to do. */
export const openBelow = async (place: Place, id: string): Promise<number> => {
  const open = await ask<unknown>(place, 'openBelow', { id });
  // Nobody can say what is below, so nothing is done without a question.
  if (typeof open !== 'number') throw new NotDone('failed');
  return open;
};
/** Ticks it and all below it. `at` is what opens exactly those again. */
export const finishAll = (place: Place, id: string) =>
  ask<{ at: number }>(place, 'finishAll', { id });
export const openAgain = (place: Place, id: string, at: number) =>
  ask<unknown>(place, 'openAgain', { id, at });

export type Named = Pick<Task, 'id' | 'name'>;
export type Choice = Named & Family;
/** Open tasks that can go above (`parent`) or below (`child`) this one. */
export async function tasksFor(
  id: string | null,
  as: 'parent' | 'child',
  typed: string
): Promise<Choice[]> {
  // Null: another search has begun since, here or in another window.
  for (let tries = 0; tries < 3; tries += 1) {
    const found = await ask<Choice[] | null>(null, 'tasksFor', {
      id,
      as,
      typed,
    });
    if (found) return found;
  }
  throw new NotDone('failed');
}
/** Where a task was before, so that Undo can put it back there. */
export type Spot = { parent: string; position: number };
/** Without a parent, it becomes a task of its own. */
export const putBelow = (
  id: string,
  to: { parent: string | null; position?: number }
) =>
  ask<{ before: Spot | null; isFirst: boolean }>(null, 'putBelow', {
    id,
    ...to,
  });

export const addList = (
  place: Place,
  id: string,
  fields: { name: string; colour: string }
) =>
  ask<List>(place, 'add', {
    kind: 'list',
    id,
    fields: { ...fields, status: 'not_started' },
  });
export const renameList = (place: Place, id: string, name: string) =>
  ask<List>(place, 'change', { kind: 'list', id, fields: { name } });

export type Kind = 'task' | 'list';
/** How many tasks went into the trash with it. */
export const remove = async (place: Place, kind: Kind, id: string) =>
  Number(await ask<unknown>(place, 'remove', { kind, id })) || 0;
/** How many are subtasks no more, because what was above them stayed there. */
export const bringBack = async (place: Place, kind: Kind, id: string) =>
  Number(await ask<unknown>(place, 'bringBack', { kind, id })) || 0;

/** What the person chose in Settings, as far as Tasks needs it. It only reads. */
export type Choices = Pick<
  LocalChoices,
  | 'tasks.sendKey'
  | 'tasks.reviewDates'
  | 'tasks.sounds'
  | 'tasks.volume'
  | 'calendar.firstDay'
  | 'calendar.hours'
> & {
  /** Then there is a way to the tasks of the workspaces on the website. */
  signedIn: boolean;
};
export const choicesQuery = queryOptions({
  queryKey: [...tasksKey, 'choices'],
  queryFn: () => ask<Choices>(null, 'taskChoices'),
});
/** Opens the tasks of the workspaces on the website. */
export const openWorkspaceTasks = () => ask<unknown>(null, 'apps.onlineTasks');

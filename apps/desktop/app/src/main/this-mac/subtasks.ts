import { randomUUID } from 'node:crypto';
import { NotAllowed } from './fields.ts';
import type { Store, Task } from './store.ts';

/**
 * A subtask is a task like any other. All that makes it one is its line in
 * `subtasks`, which names its parent. This holds after every change:
 * - a task has at most one parent, and is never below itself;
 * - a task that is not in the trash has no parent that is.
 */

/** From the task at the top to the last one below it, both included. */
export const MOST_LEVELS = 100;
/** What a page may ask about at once. */
export const MOST_PARENTS = 500;
const MOST_ROWS = 2_000;

export const hasSubtasks = (store: Store): boolean =>
  store.hasTable('subtasks');

/** The tasks that `first` selects, and all below them, as `below`. */
const BELOW = (first: string) =>
  `WITH RECURSIVE below(id) AS (
     ${first} UNION SELECT s.task FROM subtasks s JOIN below b ON s.parent = b.id
   )`;
const ITS_OWN = 'SELECT task FROM subtasks WHERE parent = @id';

/** Below which task it stands, and where among the others there. */
export type Place = { parent: string; position: number };

/** The parent of a task, with its name. Nothing for a task of its own. */
export function parentOf(
  store: Store,
  id: string
): { parent?: string; parentName?: string } {
  if (!hasSubtasks(store)) return {};
  const row = store
    .again(
      `SELECT s.parent, p.name AS parentName FROM subtasks s
       JOIN tasks p ON p.id = s.parent WHERE s.task = ?`
    )
    .get(id);
  return (row as { parent: string; parentName: string } | undefined) ?? {};
}

/** More columns for a query on `tasks`. None before the first subtask. */
export function factsOf(store: Store): string {
  if (!hasSubtasks(store)) return '';
  const count = (which = '') =>
    `(SELECT count(*) FROM subtasks s JOIN tasks c ON c.id = s.task
      WHERE s.parent = tasks.id AND c.deleted_at IS NULL AND c.state = 'here' ${which})`;
  const above = (column: string) =>
    `(SELECT ${column} FROM subtasks s JOIN tasks p ON p.id = s.parent
      WHERE s.task = tasks.id)`;
  return `, ${above('p.id')} AS parent, ${above('p.name')} AS parentName,
    ${count()} AS subtasks,
    ${count('AND c.completed IS NOT NULL')} AS subtasksDone`;
}

/** The subtasks right below each of these, in their order. */
export function subtasksOf(store: Store, parents: string[]): object[] {
  if (!hasSubtasks(store)) return [];
  return store.db
    .prepare(
      `SELECT tasks.id, name, list, priority, start, "end", completed${factsOf(store)}
       FROM json_each(?) AS wanted
       JOIN subtasks AS one ON one.parent = wanted.value
       JOIN tasks ON tasks.id = one.task
       WHERE tasks.deleted_at IS NULL AND tasks.state = 'here'
       ORDER BY wanted.key, one.position, tasks.created_at, tasks.id
       LIMIT ${MOST_ROWS}`
    )
    .all(JSON.stringify(parents)) as object[];
}

/** How many below it, on any level, are still to do. */
export function openBelow(store: Store, id: string): number {
  if (!hasSubtasks(store)) return 0;
  return store.db
    .prepare(
      `${BELOW(ITS_OWN)} SELECT count(*) FROM tasks WHERE id IN below
       AND completed IS NULL AND deleted_at IS NULL AND state = 'here'`
    )
    .pluck()
    .get({ id }) as number;
}

/** From this task up to the one at the top. */
function upFrom(store: Store, id: string): string[] {
  if (!hasSubtasks(store)) return [id];
  return store
    .again(
      `WITH RECURSIVE up(id, level) AS (
         SELECT ?, 1 UNION ALL
         SELECT s.parent, level + 1 FROM subtasks s JOIN up ON s.task = up.id
         WHERE level <= ${MOST_LEVELS}
       ) SELECT id FROM up ORDER BY level`
    )
    .pluck()
    .all(id) as string[];
}
/** How many levels a task and those below it take. */
function levelsOf(store: Store, id: string): number {
  if (!hasSubtasks(store)) return 1;
  return store
    .again(
      `WITH RECURSIVE down(id, level) AS (
         SELECT ?, 1 UNION ALL
         SELECT s.task, level + 1 FROM subtasks s JOIN down ON s.parent = down.id
         WHERE level <= ${MOST_LEVELS}
       ) SELECT max(level) FROM down`
    )
    .pluck()
    .get(id) as number;
}

/**
 * Puts a task below another one, as its last subtask. Inside one step that may
 * make a new table. Whatever it refuses, it refuses before it writes.
 */
export function link(
  store: Store,
  task: string,
  parent: string,
  at: number
): void {
  const [child, above] = [store.read('task', task), store.read('task', parent)];
  if (!child || !above) throw new NotAllowed('parent', 'not there');
  if (above.deleted_at !== null && child.deleted_at === null)
    throw new NotAllowed('parent', 'in the trash');
  const up = upFrom(store, parent);
  if (up.includes(task)) throw new NotAllowed('parent', 'below itself');
  if (up.length + levelsOf(store, task) > MOST_LEVELS)
    throw new NotAllowed('parent', 'too many levels');
  store.makeTable('subtasks');
  store
    .again(
      `INSERT INTO subtasks (task, parent, position) VALUES (@task, @parent,
         (SELECT coalesce(max(position), -1) + 1 FROM subtasks WHERE parent = @parent))
       ON CONFLICT (task) DO UPDATE
       SET parent = excluded.parent, position = excluded.position`
    )
    .run({ task, parent });
  store
    .again(
      'UPDATE tasks SET changed_at = @at WHERE id = @task AND deleted_at IS NULL'
    )
    .run({ at, task });
}

/**
 * Puts a task that is there below another one, or makes it a task of its own.
 * It keeps its list. Returns where it was, so that Undo can put it back there.
 */
export function putBelow(
  store: Store,
  id: string,
  parent: string | null,
  position?: number
): Place | null {
  const change = (at: number): Place | null => {
    if (store.read('task', id)?.deleted_at !== null)
      throw new NotAllowed('id', 'not there');
    const before = hasSubtasks(store)
      ? (store
          .again('SELECT parent, position FROM subtasks WHERE task = ?')
          .get(id) as Place | undefined)
      : undefined;
    if (parent !== null) {
      link(store, id, parent, at);
      if (position !== undefined)
        store.db
          .prepare('UPDATE subtasks SET position = ? WHERE task = ?')
          .run(position, id);
    } else if (before) {
      store.again('DELETE FROM subtasks WHERE task = ?').run(id);
      store.db
        .prepare('UPDATE tasks SET changed_at = ? WHERE id = ?')
        .run(at, id);
    }
    return before ?? null;
  };
  return parent === null ? store.write(change) : store.writeNew(change);
}

/** What the page shows at once to choose from. */
export const MOST_CHOICES = 20;

/**
 * Open tasks that this one can go below (`parent`), or that can go below it
 * (`child`). None that would make a circle, and none that is there already.
 * `id`: null for a task that is still to come. `found`: only these, in this
 * order; without it, those that changed last.
 */
export function tasksFor(
  store: Store,
  id: string | null,
  as: 'parent' | 'child',
  found?: readonly string[]
): object[] {
  const out = new Set<string>();
  if (id !== null) {
    out.add(id);
    if (as === 'child') for (const one of upFrom(store, id)) out.add(one);
    if (as === 'parent') out.add(parentOf(store, id).parent ?? id);
    if (hasSubtasks(store))
      for (const one of store.db
        .prepare(
          as === 'child' ? ITS_OWN : `${BELOW(ITS_OWN)} SELECT id FROM below`
        )
        .pluck()
        .all({ id }) as string[])
        out.add(one);
  }
  const from = found
    ? 'json_each(@found) AS wanted JOIN tasks ON tasks.id = wanted.value'
    : 'tasks';
  return store.db
    .prepare(
      `SELECT tasks.id, name, list, completed, "end"${factsOf(store)} FROM ${from}
       WHERE completed IS NULL AND deleted_at IS NULL AND state = 'here'
       AND tasks.id NOT IN (SELECT value FROM json_each(@out))
       ORDER BY ${found ? 'wanted.key' : 'changed_at DESC, tasks.id'}
       LIMIT ${MOST_CHOICES}`
    )
    .all({
      out: JSON.stringify([...out]),
      ...(found && { found: JSON.stringify(found) }),
    }) as object[];
}

/** A new task below another one. Without a list, it goes to that one's. */
export function addSubtask(
  store: Store,
  parent: string,
  given: Record<string, unknown>,
  id: string = randomUUID()
): Task {
  return store.writeNew((at) => {
    const above = store.read('task', parent);
    if (!above) throw new NotAllowed('parent', 'not there');
    const list = given.list ?? above.list;
    store.addWithin('task', { ...given, list }, id, at);
    link(store, id, parent, at);
    return store.read('task', id) as Task;
  });
}

/**
 * All below the tasks of this deletion go along, from other lists too. Returns
 * how many those were.
 */
export function takeAlong(store: Store, deletion: string, at: number): number {
  if (!hasSubtasks(store)) return 0;
  return store.db
    .prepare(
      `${BELOW(`SELECT s.task FROM subtasks s JOIN tasks p ON p.id = s.parent
                WHERE p.deletion = @deletion`)}
       UPDATE tasks SET deleted_at = @at, deleted_on = @on, deletion = @deletion
       WHERE id IN below AND deleted_at IS NULL AND state = 'here'`
    )
    .run({ deletion, at, on: store.daysUsed() }).changes;
}

/**
 * After a task or a list came back: all below it that went along comes back as
 * well. Returns how many are tasks of their own now.
 */
export function comeBack(
  store: Store,
  kind: 'task' | 'list',
  id: string,
  deletion: string | null,
  at: number
): number {
  if (!hasSubtasks(store)) return 0;
  const first =
    kind === 'task'
      ? ITS_OWN
      : `SELECT s.task FROM subtasks s JOIN tasks p ON p.id = s.parent
         WHERE p.list = @id AND p.deleted_at IS NULL`;
  const along = store.db
    .prepare(
      `${BELOW(first)} SELECT id FROM tasks WHERE id IN below
       AND deletion = @deletion AND deleted_at IS NOT NULL AND state = 'here'`
    )
    .pluck()
    .all({ id, deletion }) as string[];
  for (const one of along) store.fromTrash('task', one, at);
  return loosen(store).length;
}

/**
 * A task that is in use loses a parent that is in the trash. So it never waits
 * out of sight below it. Returns which ones those were.
 */
function loosen(store: Store): string[] {
  if (!hasSubtasks(store)) return [];
  return store.db
    .prepare(
      `DELETE FROM subtasks WHERE EXISTS (
         SELECT 1 FROM tasks t, tasks p
         WHERE t.id = subtasks.task AND p.id = subtasks.parent
         AND t.deleted_at IS NULL AND p.deleted_at IS NOT NULL
       ) RETURNING task`
    )
    .pluck()
    .all() as string[];
}

/** A task went to another list. Those below it that were beside it follow. */
export function followList(
  store: Store,
  id: string,
  from: string,
  { list: to }: { list: string },
  at: number
): void {
  if (!hasSubtasks(store) || from === to) return;
  store.db
    .prepare(
      `${BELOW(ITS_OWN)} UPDATE tasks SET list = @to, changed_at = @at
       WHERE id IN below AND list = @from AND deleted_at IS NULL AND state = 'here'`
    )
    .run({ id, from, to, at });
}

/** For a change to a task `@id` and all below it. */
const withBelow = (store: Store): [string, string] =>
  hasSubtasks(store) ? [BELOW(ITS_OWN), 'OR id IN below'] : ['', ''];

/** Finishes a task and all below it, at the one moment that it returns. */
export function finishAll(
  store: Store,
  id: string
): { at: number; tasks: number } {
  return store.write((at) => {
    if (store.read('task', id)?.deleted_at !== null)
      throw new NotAllowed('id', 'not there');
    const [below, which] = withBelow(store);
    const tasks = store.db
      .prepare(
        `${below} UPDATE tasks SET completed = @at, changed_at = @at
         WHERE (id = @id ${which}) AND completed IS NULL
         AND deleted_at IS NULL AND state = 'here'`
      )
      .run({ id, at }).changes;
    return { at, tasks };
  });
}

/** Undo of `finishAll`: only what was finished at that moment is open again. */
export function openAgain(store: Store, id: string, moment: number): void {
  store.write((at) => {
    const [below, which] = withBelow(store);
    store.db
      .prepare(
        `${below} UPDATE tasks SET completed = NULL, changed_at = @at
         WHERE (id = @id ${which}) AND completed = @moment
         AND deleted_at IS NULL AND state = 'here'`
      )
      .run({ id, at, moment });
  });
}

/** From a file: which task is below which. */
export type Link = { task: string; parent: string; position: number };

/**
 * After an import has its tasks: puts them below each other again. A task that
 * has another parent here keeps it. `here`: the ID that each task has now.
 * `trashed`: which of them went into the trash now, and when they had been
 * deleted. What one step had deleted together comes back together here as well.
 */
export function bringLinks(
  store: Store,
  links: readonly Link[],
  here: ReadonlyMap<string, string>,
  trashed: ReadonlyMap<string, number>,
  at: number
): { linked: number; loose: number } {
  // First, so that a task that came back can go below a parent in use.
  const loose = new Set(loosen(store));
  const along = new Map<string, string>();
  let linked = 0;
  for (const one of links) {
    const task = here.get(one.task) ?? one.task;
    const parent = here.get(one.parent) ?? one.parent;
    // It moved to an account, so nothing here is missing a parent.
    if (!store.read('task', task)) continue;
    const known = parentOf(store, task).parent;
    if (known === parent) continue;
    if (known !== undefined) {
      loose.add(task);
      continue;
    }
    try {
      link(store, task, parent, at);
      linked++;
      loose.delete(task);
      const moment = trashed.get(task);
      if (moment !== undefined && moment === trashed.get(parent))
        along.set(task, parent);
    } catch (error) {
      if (!(error instanceof NotAllowed)) throw error;
      loose.add(task);
    }
  }
  for (const task of along.keys()) {
    let first = task;
    for (let up = along.get(first); up; up = along.get(first)) first = up;
    store
      .again(
        `UPDATE tasks SET deletion = (SELECT deletion FROM tasks WHERE id = @first)
         WHERE id = @task`
      )
      .run({ task, first });
  }
  return { linked, loose: loose.size };
}

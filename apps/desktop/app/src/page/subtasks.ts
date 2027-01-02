import {
  ask,
  type ListedTask,
  type ListRow,
  type Page,
  read,
  type TaskRow,
} from './api.ts';
import { button, h, icon, onEnter, redraw } from './dom.ts';
import { watchDraft } from './draft.ts';
import { pickTask, readParent } from './picktask.ts';
import { question } from './question.ts';
import { MOST, Room } from './room.ts';
import { notSaved } from './saver.ts';
import { cue } from './sound.ts';
import { isLate, taskRow } from './taskrow.ts';
import type { Undo } from './undo.ts';

/** The subtasks of each of these, by the ID of their parent. */
export async function readSubtasks(
  parents: readonly string[]
): Promise<Map<string, ListedTask[]>> {
  const found = new Map<string, ListedTask[]>(parents.map((id) => [id, []]));
  if (parents.length === 0) return found;
  const rows = await read<ListedTask[]>('subtasks', { of: parents }, []);
  for (const row of rows) found.get(row.parent ?? '')?.push(row);
  return found;
}

/** The tasks of a list by their parent. */
export type ByParent = ReadonlyMap<string, readonly ListedTask[]>;
export { byParent, onTop, waitingBelow } from './family.ts';

/** "2 of 5", which folds and unfolds them. Null for a task without any. */
export function foldButton(
  task: ListedTask,
  page: Page,
  isOpen: boolean,
  late: number,
  toggle: (id: string) => void
): HTMLElement | null {
  const { t } = page;
  const { subtasks = 0, subtasksDone = 0 } = task;
  if (subtasks === 0) return null;
  const count = t.subtasksDone(subtasksDone, subtasks);
  const more = late > 0 ? `, ${t.someLate(late)}` : '';
  return h(
    'button',
    {
      type: 'button',
      class: 'fold',
      'aria-expanded': String(isOpen),
      'aria-label': `${t.subtasksOf(task.name)}: ${count}${more}`,
      'data-key': `fold-${task.id}`,
      click: () => toggle(task.id),
    },
    icon('next', true) as Node,
    h('span', null, count),
    late > 0 && h('span', { class: 'late' }, t.someLate(late))
  );
}

/**
 * Ticks a task, or takes the tick away. If something below it is still to do,
 * the person says first what becomes of that.
 */
export async function tick(
  page: Page,
  undo: Undo,
  task: ListedTask,
  done: boolean,
  refresh: () => Promise<void>
): Promise<void> {
  const { t } = page;
  const { id, name } = task;
  const open =
    done && task.subtasks ? await read<number>('openBelow', { id }, 0) : 0;
  let all = false;
  if (open > 0) {
    const choice = await question(
      t.finishTitle(name),
      t.finishText(open),
      [
        ['one', t.finishOne],
        ['all', t.finishAll],
      ],
      t.cancel
    );
    // The box is ticked already, so it is drawn again as it was.
    if (!choice) return refresh();
    all = choice === 'all';
  }
  const answer = await (all
    ? ask('finishAll', { id })
    : ask('done', { id, done }));
  if (!answer.ok)
    undo.failed(
      answer.why,
      name,
      () => void tick(page, undo, task, done, refresh)
    );
  else if (done)
    undo.show(all ? t.finishedAll(name, open) : t.isDone(name), async () => {
      const { at } = (answer.value ?? {}) as { at?: number };
      await (all
        ? ask('openAgain', { id, at })
        : ask('done', { id, done: false }));
      await refresh();
    });
  await refresh();
}

type Options = {
  page: Page;
  task: TaskRow;
  lists: ListRow[];
  /** One was added: the lists behind it must be drawn again. */
  changed(): void;
  open(id: string): void;
  tick(task: ListedTask, done: boolean): void;
  /** Where it is still seen after the open task is gone. */
  say(text: string): void;
  /** Puts a task below another one, or null: makes it a task of its own. */
  place(task: ListedTask, parent: ListedTask | null): Promise<void>;
};

/** In an open task: its subtasks, and a field for one more. */
export class Subtasks {
  readonly root: HTMLElement;
  readonly #options: Options;
  readonly #count = h('small', null);
  /** What it is part of, and how to change that. */
  readonly #family = h('div', { class: 'family' });
  readonly #putBelow: HTMLElement;
  readonly #rows = h('div', null);
  readonly #name: HTMLInputElement;
  readonly #message = h('div', { hidden: true });
  readonly #room: Room;
  #adding: Promise<boolean> | null = null;
  #failed = false;
  /** The first one of this planner was added just now. */
  #isFirst = false;
  /** The ID stays the same if the same name is sent again after a lost answer. */
  #sent: { id: string; name: string } | null = null;
  #round = 0;

  constructor(options: Options) {
    this.#options = options;
    const { t } = options.page;
    const { task } = options;
    this.#room = new Room(t, MOST.taskName);
    this.#name = h('input', {
      type: 'text',
      'aria-label': t.addSubtask,
      placeholder: t.addSubtask,
      input: () => {
        const fits = this.#room.fitsIn(this.#message, this.#name.value);
        if (this.#room.message.isConnected) this.#message.hidden = fits;
      },
      keydown: (event: KeyboardEvent) => {
        const needsCommand =
          options.page.choices()['tasks.sendKey'] === 'cmd-enter';
        if (needsCommand && !event.metaKey && !event.ctrlKey) return;
        onEnter(() => void this.#send())(event);
      },
    });
    this.#putBelow = button(t.putBelow, () => void this.#move(), {
      kind: 'plain',
      'data-key': 'put-below',
    });
    this.#drawFamily(task);
    this.root = h(
      'section',
      { class: 'subtasks', 'aria-labelledby': 'subtasks' },
      this.#family,
      h('h3', { id: 'subtasks' }, t.subtasks, this.#count),
      this.#rows,
      h('div', { class: 'add' }, icon('plus') as Node, this.#name),
      this.#message,
      button(t.addExisting, () => void this.#addExisting(), {
        kind: 'plain existing',
      })
    );
    void this.refresh();
  }

  #drawFamily({ parent, parentName }: Partial<ListedTask>): void {
    const { page, task, open, place } = this.#options;
    const { t } = page;
    redraw(
      this.#family,
      parent &&
        button(t.partOf(parentName ?? ''), () => open(parent), {
          kind: 'plain part-of',
          'data-key': 'part-of',
        }),
      this.#putBelow,
      parent &&
        button(
          t.makeOwn,
          // This button goes, so the keyboard goes to the one that stays.
          () => void place(task, null).then(() => this.#putBelow.focus()),
          { kind: 'plain', 'data-key': 'make-own' }
        )
    );
  }

  async #move(): Promise<void> {
    const { page, task, place } = this.#options;
    const title = page.t.whichParent(task.name);
    const parent = await pickTask(page, title, task.id, 'parent');
    if (parent) await place(task, parent);
  }

  async #addExisting(): Promise<void> {
    const { page, task, place } = this.#options;
    const title = page.t.whichChild(task.name);
    const child = await pickTask(page, title, task.id, 'child');
    if (child) await place(child, task);
  }

  async refresh(): Promise<void> {
    const round = ++this.#round;
    const { page, task, lists, open } = this.#options;
    const [found, family] = await Promise.all([
      readSubtasks([task.id]),
      readParent(task),
    ]);
    if (round !== this.#round) return;
    this.#drawFamily(family);
    const rows = found.get(task.id) ?? [];
    const done = rows.filter(({ completed }) => completed !== null).length;
    this.#count.textContent =
      rows.length > 0 ? page.t.subtasksDone(done, rows.length) : '';
    redraw(
      this.#rows,
      rows.length > 0 &&
        h(
          'ul',
          { class: 'rows' },
          ...rows.map((row) =>
            taskRow(row, page, {
              // The list of the task itself is above already.
              lists: lists.filter(({ id }) => id !== task.list),
              showsDue: true,
              showsParent: false,
              open,
              tick: this.#options.tick,
            })
          )
        )
    );
  }

  async #send(): Promise<void> {
    const isTask = this.#name.value.trim() !== '';
    if ((await this.save()) && isTask) {
      cue(this.#options.page, 'create');
      this.#name.focus();
    }
  }

  /** True when nothing is left to add. */
  save(): Promise<boolean> {
    // A second Enter must not make two of them.
    this.#adding ??= this.#add().finally(() => {
      this.#adding = null;
    });
    return this.#adding;
  }

  /** Who saw before that it can't be saved may leave, as from other fields. */
  async leave(): Promise<boolean> {
    const seen = this.#failed;
    this.#isFirst = false;
    if (await this.save()) {
      const { page, say } = this.#options;
      if (this.#isFirst) say(page.t.noOlder);
      return true;
    }
    return seen && this.#room.fits(this.#name.value);
  }

  async #add(): Promise<boolean> {
    const name = this.#name.value;
    if (!name.trim()) return true;
    if (!this.#room.fitsIn(this.#message, name)) return false;
    const { page, task, changed } = this.#options;
    const { t } = page;
    const current = watchDraft(
      () => this.#name,
      () => this.#name.value
    );
    this.#name.readOnly = true;
    if (this.#sent?.name !== name)
      this.#sent = { id: crypto.randomUUID(), name };
    const answer = await ask('add', {
      kind: 'task',
      id: this.#sent.id,
      parent: task.id,
      fields: {
        name,
        description: '',
        // That of the task above.
        list: null,
        priority: null,
        start: null,
        end: null,
        completed: null,
      },
    });
    this.#name.readOnly = false;
    if (!answer.ok) {
      this.#failed = true;
      this.#message.replaceChildren(
        notSaved(
          t,
          answer.why,
          () => name,
          () => void this.#send()
        )
      );
      this.#message.hidden = false;
      return false;
    }
    this.#failed = false;
    this.#sent = null;
    if (current()) this.#name.value = '';
    const { isFirst } = (answer.value ?? {}) as { isFirst?: boolean };
    this.#isFirst = isFirst === true;
    this.#message.hidden = !isFirst;
    this.#message.replaceChildren(
      ...(isFirst
        ? [h('p', { class: 'quiet', role: 'status' }, t.noOlder)]
        : [])
    );
    changed();
    await this.refresh();
    return current() || this.#name.value === '';
  }
}

/** How many of these are late now. */
export const lateOnes = (tasks: readonly ListedTask[], now: Date): number =>
  tasks.filter((task) => task.completed === null && isLate(task, now)).length;

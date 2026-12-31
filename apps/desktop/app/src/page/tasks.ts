import { AddTask } from './addtask.ts';
import { cue } from './sound.ts';
import {
  byParent,
  type ByParent,
  foldButton,
  lateOnes,
  onTop,
  readSubtasks,
  Subtasks,
  tick,
  waitingBelow,
} from './subtasks.ts';
import { isLate, showsDue, taskRow } from './taskrow.ts';
import { putBack, trashRows } from './bin.ts';
import { watchDraft } from './draft.ts';
import type { SideEvent } from '../shared/side/list.ts';
import {
  ask,
  type ListedTask,
  type ListRow,
  type Page,
  read,
  type TaskRow,
  type TrashRow,
  type View,
} from './api.ts';
import { daysBetween } from './dates.ts';
import { button, h, iconButton, onEnter, redraw } from './dom.ts';
import { type Panel, taskPanel } from './panel.ts';
import { placeTask } from './picktask.ts';
import { MOST, Room } from './room.ts';
import { notSaved } from './saver.ts';
import { isFixed, tasksSide } from './tasklists.ts';
import type { Undo } from './undo.ts';

/** As many as the app sends at once. */
const MOST_ROWS = 2_000;
/** As many tasks as the app tells the subtasks of at once. */
const MOST_UNFOLDED = 500;
const LIST_COLOURS = ['BLUE', 'GREEN', 'PURPLE', 'ORANGE', 'RED', 'GRAY'];

export { AddTask, taskRow };

export class Tasks implements View {
  /** "open", "done", "trash", "new" or the ID of a list. */
  #at = 'open';
  #lists: ListRow[] = [];
  #panel: Panel | null = null;
  #below: Subtasks | null = null;
  /** Those whose subtasks are shown, until the app ends. */
  readonly #unfolded = new Set<string>();
  readonly #page: Page;
  readonly #undo: Undo;
  readonly #add: AddTask;
  readonly #head = h('div', null);
  readonly #rows = h('div', null);
  readonly #scroll: HTMLElement;
  readonly #top: HTMLElement;
  readonly #work: HTMLElement;
  /** Only the last question counts when several are on their way. */
  #round = 0;
  #opening = 0;

  constructor(page: Page, undo: Undo) {
    this.#page = page;
    this.#undo = undo;
    const { t } = page;
    this.#add = new AddTask(page, () => void this.refresh());
    this.#top = h(
      'header',
      { class: 'top' },
      h('h1', null, t.tasks),
      h(
        'div',
        { class: 'right' },
        iconButton(t.trash, 'trash', page.showTrash),
        iconButton(t.addTask, 'plus', () => void this.#begin())
      )
    );
    this.#scroll = h(
      'div',
      { class: 'scroll' },
      this.#head,
      this.#add.root,
      this.#rows
    );
    this.#work = h(
      'div',
      { class: 'work tasks' },
      h('main', { class: 'content' }, this.#scroll, undo.place('tasks'))
    );
  }

  parts(): HTMLElement[] {
    return [this.#top, this.#work];
  }

  canUpdate(): boolean {
    return !this.#panel && this.#add.canUpdate() && !this.#unfinishedName();
  }

  async save(): Promise<boolean> {
    const saved = (await this.#panel?.save()) ?? true;
    const isAdded = await this.#add.add();
    return isAdded && saved && !this.#unfinishedName();
  }

  /** A draft or an unanswered write must survive both navigation and quit. */
  #unfinishedName(): HTMLInputElement | null {
    const field = this.#head.querySelector('input');
    if (!field) return null;
    return field.readOnly || field.value !== field.dataset.original
      ? field
      : null;
  }

  async show(at: string): Promise<void> {
    const unfinished = at === this.#at ? null : this.#unfinishedName();
    if (unfinished) {
      // Another list would take its place, and the whole name would be gone.
      return unfinished.focus();
    }
    if (at !== this.#at) this.#scroll.scrollTop = 0;
    this.#at = at;
    await this.refresh();
    if (at === 'new') this.#head.querySelector('input')?.focus();
  }

  /** Something was done in the list beside the page. */
  done(event: SideEvent): void {
    const name = this.#unfinishedName();
    if (name) return name.focus();
    if (event.is === 'open') return void this.show(event.id);
    if (event.is === 'do') return void this.#begin();
    if (event.is !== 'menu') return;
    const list = this.#lists.find(({ id }) => id === event.id);
    if (!list) return;
    if (event.action === 'delete')
      return void this.#remove('list', list.id, list.name);
    if (event.action !== 'rename') return;
    void this.show(list.id).then(() => {
      if (this.#at === list.id && !this.#head.querySelector('input'))
        this.#nameField(list);
    });
  }

  /** A new task goes to the list that is showing, or where all are. */
  async #begin(): Promise<void> {
    if (this.#at !== 'open' && isFixed(this.#at)) await this.show('open');
    this.#add.focus();
  }

  async open(id: string): Promise<void> {
    const turn = ++this.#opening;
    if (this.#panel?.id === id) return this.#panel.focus();
    if (!(await this.#leave())) return;
    const current = watchDraft(
      () => this.#panel,
      () => this.#opening
    );
    const task = await read<TaskRow | null>('read', { kind: 'task', id }, null);
    if (turn !== this.#opening) return;
    if (!task || task.deleted_at !== null) return this.refresh();
    const lists = await read<ListRow[]>('lists', {}, []);
    if (turn !== this.#opening || !current() || this.#panel) return;
    this.#lists = lists;
    const page = this.#page;
    this.#below = new Subtasks({
      page,
      task,
      lists,
      changed: () => void this.refresh(),
      open: (one) => void this.open(one),
      tick: (one, done) => void this.#tick(one, done),
      say: (text) => this.#undo.show(text),
      place: (one, parent) =>
        placeTask(page, this.#undo, one, parent, () => this.#refreshBoth()),
    });
    this.#panel = taskPanel(
      {
        page,
        saved: () => void this.refresh(),
        close: () => void this.close(),
        deleted: (task, name) => void this.#remove('task', task, name),
      },
      task,
      this.#lists,
      this.#below
    );
    this.#work.append(this.#panel.root);
    this.#work.classList.add('with-entry');
    this.#panel.focus();
    await this.refresh();
  }

  async close(): Promise<void> {
    this.#opening++;
    const id = this.#panel?.id;
    if (!id || !(await this.#leave())) return;
    await this.refresh();
    const row = this.#rows.querySelector<HTMLElement>(`[data-key="${id}"]`);
    row?.focus();
  }

  async refresh(): Promise<void> {
    const round = ++this.#round;
    const at = this.#at;
    const rows = ['new', 'trash'].includes(at)
      ? []
      : read<ListedTask[]>('tasks', { show: at }, []);
    const [lists, counts, tasks, trash, below] = await Promise.all([
      read<ListRow[]>('lists', {}, []),
      read('counts', {}, { open: 0, done: 0 }),
      rows,
      at === 'trash' ? read<TrashRow[]>('trash', {}, []) : [],
      readSubtasks([...this.#unfolded].slice(-MOST_UNFOLDED)),
    ]);
    if (round !== this.#round) return;
    this.#lists = lists;
    const isList = lists.some(({ id }) => id === at);
    // The list was deleted, or is part of another planner.
    if (!isList && !isFixed(at)) return this.show('open');
    this.#page.side(tasksSide({ lists, counts, at }, this.#page.t));
    this.#add.root.hidden = at !== 'open' && !isList;
    this.#add.update(lists, isList ? at : null);
    this.#drawHead(lists.find(({ id }) => id === at));
    if (at === 'trash') this.#drawTrash(trash);
    else this.#drawTasks(tasks, below);
  }

  async #leave(): Promise<boolean> {
    const panel = this.#panel;
    if (!panel) return true;
    if (!(await panel.leave())) return false;
    if (this.#panel !== panel) return false;
    this.#drop();
    return true;
  }

  #drop(): void {
    this.#panel?.root.remove();
    this.#panel = null;
    this.#below = null;
    this.#work.classList.remove('with-entry');
  }

  /** Above a list: its name, to change or delete it. */
  #drawHead(list: ListRow | undefined): void {
    const { t } = this.#page;
    if (this.#at === 'new') {
      if (!this.#head.querySelector('input')) this.#nameField(null);
      return;
    }
    // Someone is writing the name now.
    if (list && this.#head.querySelector('input')?.dataset.list === list.id)
      return;
    if (!list) return this.#head.replaceChildren();
    redraw(
      this.#head,
      h(
        'div',
        { class: 'head list-head' },
        h('h2', null, list.name),
        button(t.rename, () => this.#nameField(list), {
          kind: 'plain',
          'data-key': 'rename',
        }),
        button(
          t.deleteList,
          () => void this.#remove('list', list.id, list.name),
          {
            kind: 'plain danger',
            'data-key': 'delete',
          }
        )
      )
    );
  }

  #nameField(list: ListRow | null): void {
    const { t } = this.#page;
    // A late add may have created a list even though this editor now has
    // newer text. Save the next edit to that list instead of adding twice.
    let target = list?.id;
    let revision = 0;
    const message = h('p', { class: 'quiet empty', role: 'alert' });
    const room = new Room(t, MOST.listName, () => end(target ?? 'open'));
    /** The store looks at the name without the spaces around it. */
    const fits = () => room.fitsIn(message, field.value.trim());
    const save = async () => {
      const name = field.value.trim();
      if (field.readOnly || this.#head.querySelector('input') !== field) return;
      if (target && name === field.dataset.original) return end(target);
      if (!name || !fits()) return;
      const current = watchDraft(
        () => this.#head.querySelector('input'),
        () => revision
      );
      const sent = field.value;
      field.readOnly = true;
      const colour = LIST_COLOURS[this.#lists.length % LIST_COLOURS.length];
      const answer = await (target
        ? ask('change', { kind: 'list', id: target, fields: { name } })
        : ask('add', {
            kind: 'list',
            fields: { name, status: 'not_started', colour },
          }));
      field.readOnly = false;
      if (this.#head.querySelector('input') !== field) return;
      if (answer.ok) {
        const saved = answer.value as { id: string; name?: string };
        target = saved.id;
        field.setAttribute('data-original', saved.name ?? name);
        if (current() && sent === field.value) end(target);
        return;
      }
      if (!current() || sent !== field.value) return;
      if (answer.why === 'not-allowed') message.textContent = t.nameTaken;
      else
        message.replaceChildren(
          notSaved(
            t,
            answer.why,
            () => name,
            () => void save()
          )
        );
      field.focus();
    };
    const end = (at: string) => {
      if (field.readOnly || this.#head.querySelector('input') !== field) return;
      this.#head.replaceChildren();
      void this.show(at);
    };
    const field = h('input', {
      class: 'field',
      type: 'text',
      value: list?.name ?? '',
      'aria-label': t.listName,
      placeholder: t.listName,
      'data-list': list?.id ?? '',
      'data-original': list?.name ?? '',
      input: () => {
        revision++;
        fits();
      },
      keydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing)
          return end(target ?? 'open');
        onEnter(() => void save())(event);
      },
      ...(list && {
        blur: (event: FocusEvent) => {
          if (event.relatedTarget !== cancel) void save();
        },
      }),
    });
    const cancel = button(t.cancel, () => end(target ?? 'open'), {
      'data-key': 'cancel-list',
      mousedown: (event: MouseEvent) => event.preventDefault(),
    });
    this.#head.replaceChildren(
      h(
        'div',
        { class: 'head list-head' },
        field,
        !list && button(t.add, () => void save(), { kind: 'main' }),
        cancel
      ),
      message
    );
    field.focus();
    field.select();
  }

  #showsDue(task: ListedTask): boolean {
    const list = this.#lists.find(({ id }) => id === task.list);
    return showsDue(list, this.#page);
  }

  #toggle(id: string): void {
    if (!this.#unfolded.delete(id)) this.#unfolded.add(id);
    void this.refresh();
  }

  /** Its line and, unfolded, its subtasks below it. */
  #row(
    task: ListedTask,
    waits: ByParent,
    below: Map<string, ListedTask[]>,
    isInside = false
  ): HTMLElement[] {
    const isOpen = below.has(task.id);
    const waiting = waitingBelow(task.id, waits).filter((one) =>
      this.#showsDue(one)
    );
    const fold = foldButton(
      task,
      this.#page,
      isOpen,
      isOpen ? 0 : lateOnes(waiting, this.#page.now()),
      (id) => this.#toggle(id)
    );
    const line = taskRow(task, this.#page, {
      fold,
      showsDue: this.#showsDue(task),
      showsParent: !isInside,
      // Its name is above the rows already.
      lists: this.#lists.filter(({ id }) => id !== this.#at),
      chosen: this.#panel?.id ?? null,
      open: (id) => void this.open(id),
      tick: (one, done) => void this.#tick(one, done),
    });
    const inside = fold ? (below.get(task.id) ?? []) : [];
    if (inside.length === 0) return [line];
    const children = inside.flatMap((one) =>
      this.#row(one, waits, below, true)
    );
    return [
      line,
      h('li', { class: 'below' }, h('ul', { class: 'rows' }, ...children)),
    ];
  }

  /** What decides its place: the first date of it and of what is folded in. */
  #due(task: ListedTask, waits: ByParent): number | null {
    const dates = [task, ...waitingBelow(task.id, waits)]
      .filter((one) => this.#showsDue(one))
      .flatMap(({ end }) => (end === null ? [] : [end]));
    return dates.length > 0 ? Math.min(...dates) : null;
  }

  #drawTasks(rows: ListedTask[], below: Map<string, ListedTask[]>): void {
    const tasks = onTop(rows, below);
    const waits = byParent(rows);
    const inside = [...below.values()].flat().length;
    const { t } = this.#page;
    const now = this.#page.now();
    if (this.#at === 'new') return this.#rows.replaceChildren();
    const more =
      Math.max(rows.length, inside) >= MOST_ROWS &&
      h('p', { class: 'quiet empty' }, t.more(MOST_ROWS));
    if (this.#at === 'done')
      return redraw(
        this.#rows,
        tasks.length === 0
          ? h('p', { class: 'quiet empty' }, t.nothingDone)
          : h(
              'ul',
              { class: 'rows' },
              ...tasks.flatMap((one) => this.#row(one, waits, below))
            ),
        more
      );
    const groups: [string, ListedTask[], boolean][] = [
      [t.late, [], true],
      [t.today, [], false],
      [t.later, [], false],
      [t.noDate, [], false],
      // Their dates are hidden, so nothing is said about them.
      [t.inReview, [], false],
    ];
    for (const task of tasks) {
      const end = this.#due(task, waits);
      const at =
        end === null
          ? this.#showsDue(task)
            ? 3
            : 4
          : isLate({ ...task, end }, now)
            ? 0
            : daysBetween(now, new Date(end)) === 0
              ? 1
              : 2;
      groups[at]?.[1].push(task);
    }
    redraw(
      this.#rows,
      tasks.length === 0 && h('p', { class: 'quiet empty' }, t.nothingToDo),
      ...groups
        .filter(([, some]) => some.length > 0)
        .map(([name, some, late]) =>
          h(
            'section',
            { class: late ? 'group late' : 'group' },
            h('h2', null, name, h('small', null, String(some.length))),
            h(
              'ul',
              { class: 'rows' },
              ...some.flatMap((one) => this.#row(one, waits, below))
            )
          )
        ),
      more
    );
  }

  #drawTrash(rows: TrashRow[]): void {
    redraw(
      this.#rows,
      ...trashRows(this.#page, rows, (row) => void this.#putBack(row))
    );
  }

  async #putBack(row: TrashRow): Promise<void> {
    await putBack(this.#page, this.#undo, row, () => this.refresh());
  }

  async #tick(task: ListedTask, done: boolean): Promise<void> {
    await tick(this.#page, this.#undo, task, done, () => this.#refreshBoth());
  }

  /** The list and the open task. */
  async #refreshBoth(): Promise<void> {
    await Promise.all([this.refresh(), this.#below?.refresh()]);
  }

  /** The open task went into the trash along with one above it. */
  async #wentAlong(panel: Panel | null): Promise<boolean> {
    if (!panel) return false;
    const { id } = panel;
    const task = await read<TaskRow | null>('read', { kind: 'task', id }, null);
    return task !== null && task.deleted_at !== null;
  }

  async #remove(
    kind: 'task' | 'list',
    id: string,
    name: string
  ): Promise<void> {
    // What was typed last goes into the trash with it. If that can't be saved,
    // the entry stays open and says why.
    const panel = this.#panel;
    if (panel && !(await panel.leave())) return;
    if (panel !== this.#panel) return;
    const affected =
      panel && (kind === 'task' ? panel.id === id : panel.inList?.(id));
    const current = watchDraft(
      () => this.#panel,
      () => this.#opening
    );
    if (affected) panel.root.inert = true;
    const answer = await ask('remove', { kind, id });
    if (affected) panel.root.inert = false;
    if (!answer.ok) {
      const again = () => void this.#remove(kind, id, name);
      return this.#undo.failed(answer.why, name, again);
    }
    cue(this.#page, 'delete');
    const tasks = Number(answer.value);
    const isGone = affected || (tasks > 0 && (await this.#wentAlong(panel)));
    if (isGone && current()) this.#drop();
    const { t } = this.#page;
    const along = kind === 'list' ? t.listInTrash : t.taskInTrash;
    const text = tasks > 0 ? along(name, tasks) : t.inTrash(name);
    this.#undo.show(text, async () => {
      await ask('bringBack', { kind, id });
      await this.#refreshBoth();
    });
    void this.#below?.refresh();
    if (id === this.#at) this.#at = 'open';
    await this.refresh();
  }
}

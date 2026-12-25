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
import { clock, daysBetween, dueAt, hasDueTime, shortDate } from './dates.ts';
import {
  button,
  choice,
  h,
  icon,
  onEnter,
  type Option,
  redraw,
} from './dom.ts';
import { hueOf, type Panel, priorityOptions, taskPanel } from './panel.ts';
import { notSaved } from './saver.ts';
import type { Undo } from './undo.ts';

/** As many as the app sends at once. */
const MOST_ROWS = 2_000;
const LIST_COLOURS = ['BLUE', 'GREEN', 'PURPLE', 'ORANGE', 'RED', 'GRAY'];

type RowOptions = {
  lists: ListRow[];
  chosen?: string | null;
  open(id: string): void;
  tick(task: ListedTask, done: boolean): void;
};

const isLate = (task: ListedTask, now: Date) =>
  task.end !== null && task.end < now.getTime();

function dueText(task: ListedTask, page: Page): string {
  const { t, language } = page;
  const now = page.now();
  if (task.completed !== null) {
    const at = new Date(task.completed);
    const ago = daysBetween(at, now);
    if (ago === 0) return t.today;
    return ago === 1 ? t.yesterday : shortDate(at, language, now);
  }
  if (task.end === null) return '';
  const at = new Date(task.end);
  if (daysBetween(now, at) !== 0) return shortDate(at, language, now);
  return hasDueTime(task.end) ? clock(at) : t.today;
}

/** One line with a box to tick. Home shows the same ones. */
export function taskRow(
  task: ListedTask,
  page: Page,
  { lists, chosen, open, tick }: RowOptions
): HTMLElement {
  const { t } = page;
  const list = lists.find(({ id }) => id === task.list);
  const done = task.completed !== null;
  const due = dueText(task, page);
  const { priority } = task;
  const flag = priority && priority !== 'normal' && !done;
  const box = h('input', {
    type: 'checkbox',
    class: 'check',
    checked: done,
    'data-key': `box-${task.id}`,
    'aria-label': `${t.done}: ${task.name}`,
    change: () => tick(task, box.checked),
  });
  return h(
    'li',
    {
      class: `task${chosen === task.id ? ' chosen' : ''}${done ? ' done' : ''}`,
    },
    box,
    h(
      'button',
      {
        type: 'button',
        class: 'name',
        'data-key': task.id,
        ...(chosen === task.id && { 'aria-expanded': 'true' }),
        click: () => open(task.id),
      },
      task.name
    ),
    h(
      'span',
      { class: 'facts' },
      flag &&
        h(
          'span',
          { class: priority === 'critical' ? 'urgent' : priority },
          icon('flag', true),
          t[priority]
        ),
      list &&
        h(
          'span',
          { class: 'list' },
          h('i', { class: `dot ${hueOf(list.colour)}` }),
          list.name
        ),
      due !== '' &&
        h('span', { class: !done && isLate(task, page.now()) && 'late' }, due)
    )
  );
}

/** The list a new task goes to when nobody names one. */
const firstList = (lists: ListRow[]) =>
  lists.find(({ status }) => status !== 'done' && status !== 'closed') ??
  lists[0];

/** The field for a new task. Its other fields appear with the first letter. */
export class AddTask {
  readonly root = h('div', null);
  readonly #page: Page;
  readonly #added: () => void;
  readonly #name: HTMLInputElement;
  readonly #message = h('div', { hidden: true });
  readonly #line: HTMLElement;
  readonly #more = h('span', { hidden: true });
  readonly #due: HTMLInputElement;
  #lists: ListRow[] = [];
  /** The one now showing, or null. */
  #list: string | null = null;
  /** What the person chose instead. */
  #chosen: string | null = null;
  #choice: HTMLElement = h('span', null);
  #priority = '';
  #adding = false;

  constructor(page: Page, added: () => void) {
    this.#page = page;
    this.#added = added;
    const { t } = page;
    this.#name = h('input', {
      type: 'text',
      maxlength: 1024,
      'aria-label': t.addTask,
      placeholder: t.addTask,
      input: () => this.#showMore(),
      keydown: onEnter(() => void this.add()),
    });
    this.#due = h('input', {
      class: 'field',
      type: 'date',
      max: '9999-12-30',
      'aria-label': t.due,
    });
    this.#line = h('div', { class: 'add' }, icon('plus'), this.#name);
    this.root.append(this.#line, this.#message);
  }

  /** `list`: the one now showing, or null. */
  update(lists: ListRow[], list: string | null): void {
    const isOpen = this.#more.isConnected;
    if (list !== this.#list && !isOpen) this.#chosen = null;
    const names = () =>
      JSON.stringify(this.#lists.map(({ id, name }) => [id, name]));
    const before = [this.#goesTo(), names()].join();
    this.#lists = lists;
    this.#list = list;
    // The other fields stay as they are: somebody is filling them in.
    if (isOpen && before !== [this.#goesTo(), names()].join())
      this.#drawChoice();
  }

  #goesTo(): string | null {
    const isThere = this.#lists.some(({ id }) => id === this.#chosen);
    const chosen = isThere ? this.#chosen : null;
    return chosen ?? this.#list ?? firstList(this.#lists)?.id ?? null;
  }

  #drawChoice(): void {
    const before = this.#choice;
    this.#choice = choice(
      this.#lists.map(({ id, name }) => [id, name]),
      this.#goesTo() ?? '',
      (value) => {
        this.#chosen = value;
      },
      {
        'aria-label': this.#page.t.list,
        hidden: this.#lists.length === 0,
      }
    );
    before.replaceWith(this.#choice);
  }

  /** True when nothing is left to add. */
  async add(): Promise<boolean> {
    const name = this.#name.value;
    if (!name.trim()) return true;
    if (this.#adding) return false;
    this.#adding = true;
    const fields = {
      name,
      description: '',
      list: this.#goesTo(),
      priority: this.#priority || null,
      start: null,
      end: dueAt(this.#due.value, ''),
      completed: null,
    };
    const answer = await ask('add', { kind: 'task', fields });
    this.#adding = false;
    this.#message.hidden = answer.ok;
    if (!answer.ok) {
      const { t } = this.#page;
      const again = () => void this.add();
      this.#message.replaceChildren(notSaved(t, answer.why, () => name, again));
      return false;
    }
    this.#name.value = '';
    this.#due.value = '';
    this.#chosen = null;
    this.#priority = '';
    this.#hideMore();
    this.#added();
    return true;
  }

  #hideMore(): void {
    this.#line.classList.remove('open');
    for (const child of [...this.#line.children].slice(2)) child.remove();
    this.#more.remove();
  }

  #showMore(): void {
    if (!this.#name.value.trim()) return this.#hideMore();
    if (this.#more.isConnected) return;
    const { t } = this.#page;
    this.#line.classList.add('open');
    this.#drawChoice();
    this.#line.append(
      this.#choice,
      this.#due,
      choice(
        priorityOptions(t),
        this.#priority,
        (value) => {
          this.#priority = value;
        },
        { 'aria-label': t.priority }
      ),
      button(t.add, () => void this.add(), { kind: 'main' }),
      this.#more
    );
  }
}

export class Tasks implements View {
  /** "open", "done", "trash", "new" or the ID of a list. */
  #at = 'open';
  #lists: ListRow[] = [];
  #panel: Panel | null = null;
  readonly #page: Page;
  readonly #undo: Undo;
  readonly #add: AddTask;
  readonly #side = h('nav', { class: 'side' });
  readonly #pick = h('div', { class: 'pick-list' });
  readonly #head = h('div', null);
  readonly #rows = h('div', null);
  readonly #scroll: HTMLElement;
  readonly #work: HTMLElement;
  /** Only the last question counts when several are on their way. */
  #round = 0;

  constructor(page: Page, undo: Undo) {
    this.#page = page;
    this.#undo = undo;
    const { t } = page;
    this.#add = new AddTask(page, () => void this.refresh());
    this.#side.setAttribute('aria-label', t.lists);
    this.#scroll = h(
      'div',
      { class: 'scroll' },
      h('h1', { class: 'unseen' }, t.tasks),
      this.#pick,
      this.#head,
      this.#add.root,
      this.#rows
    );
    this.#work = h(
      'div',
      { class: 'work tasks' },
      this.#side,
      h('main', { class: 'content' }, this.#scroll, undo.place('tasks'))
    );
  }

  parts(): HTMLElement[] {
    return [this.#work];
  }

  async save(): Promise<boolean> {
    const saved = (await this.#panel?.save()) ?? true;
    return (await this.#add.add()) && saved;
  }

  async show(at: string): Promise<void> {
    if (at !== this.#at) this.#scroll.scrollTop = 0;
    this.#at = at;
    await this.refresh();
    if (at === 'new') this.#head.querySelector('input')?.focus();
  }

  async open(id: string): Promise<void> {
    if (this.#panel?.id === id) return this.#panel.focus();
    if (!(await this.#leave())) return;
    const task = await read<TaskRow | null>('read', { kind: 'task', id }, null);
    if (!task || task.deleted_at !== null) return this.refresh();
    this.#lists = await read<ListRow[]>('lists', {}, []);
    const page = this.#page;
    this.#panel = taskPanel(
      {
        page,
        saved: () => void this.refresh(),
        close: () => void this.close(),
        deleted: (task, name) => void this.#remove('task', task, name),
      },
      task,
      this.#lists
    );
    this.#work.append(this.#panel.root);
    this.#work.classList.add('with-entry');
    this.#panel.focus();
    await this.refresh();
  }

  async close(): Promise<void> {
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
    const [lists, counts, tasks, trash] = await Promise.all([
      read<ListRow[]>('lists', {}, []),
      read('counts', {}, { open: 0, done: 0 }),
      rows,
      at === 'trash' ? read<TrashRow[]>('trash', {}, []) : [],
    ]);
    if (round !== this.#round) return;
    this.#lists = lists;
    const isList = lists.some(({ id }) => id === at);
    // The list was deleted, or is part of another planner.
    if (!isList && !['open', 'done', 'trash', 'new'].includes(at))
      return this.show('open');
    this.#drawSide(counts);
    this.#add.root.hidden = at !== 'open' && !isList;
    this.#add.update(lists, isList ? at : null);
    this.#drawHead(lists.find(({ id }) => id === at));
    if (at === 'trash') this.#drawTrash(trash);
    else this.#drawTasks(tasks);
  }

  async #leave(): Promise<boolean> {
    const panel = this.#panel;
    if (!panel) return true;
    if (!(await panel.leave())) return false;
    if (this.#panel === panel) this.#drop();
    return true;
  }

  #drop(): void {
    this.#panel?.root.remove();
    this.#panel = null;
    this.#work.classList.remove('with-entry');
  }

  /** The app's own "Done" list holds nothing here: a done task stays put. */
  #shownLists(): ListRow[] {
    return this.#lists.filter(
      ({ id, status, open }) =>
        (status !== 'done' && status !== 'closed') ||
        open > 0 ||
        id === this.#at
    );
  }

  #drawSide(counts: { open: number; done: number }): void {
    const { t } = this.#page;
    const item = (at: string, text: string, before: Node, count = 0) =>
      h(
        'button',
        {
          type: 'button',
          class: 'side-row',
          'data-key': at,
          ...(at === this.#at && { 'aria-current': 'page' }),
          click: () => void this.show(at),
        },
        before,
        h('span', { class: at === 'new' && 'quiet' }, text),
        count > 0 && h('small', null, String(count))
      );
    const lists = this.#shownLists();
    redraw(
      this.#side,
      item('open', t.allOpen, icon('tasks', true), counts.open),
      item('done', t.done, icon('check', true), counts.done),
      h('h2', null, t.lists),
      ...lists.map(({ id, name, colour, open }) =>
        item(id, name, h('i', { class: `dot ${hueOf(colour)}` }), open)
      ),
      item('new', t.newList, icon('plus', true)),
      h('div', { class: 'low' }),
      item('trash', t.trash, icon('trash', true))
    );
    const options: Option[] = [
      ['open', t.allOpen],
      ['done', t.done],
      ...lists.map(({ id, name }) => [id, name] as Option),
      ['new', `${t.newList}…`],
      ['trash', t.trash],
    ];
    redraw(
      this.#pick,
      choice(options, this.#at, (at) => void this.show(at), {
        'aria-label': t.lists,
        'data-key': 'pick',
      })
    );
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
          { kind: 'plain danger', 'data-key': 'delete' }
        )
      )
    );
  }

  #nameField(list: ListRow | null): void {
    const { t } = this.#page;
    const message = h('p', { class: 'quiet empty', role: 'alert' });
    let saving = false;
    const save = async () => {
      const name = field.value.trim();
      if (saving) return;
      if (list && (!name || name === list.name)) return end(list.id);
      if (!name) return;
      saving = true;
      const colour = LIST_COLOURS[this.#lists.length % LIST_COLOURS.length];
      const answer = await (list
        ? ask('change', { kind: 'list', id: list.id, fields: { name } })
        : ask('add', {
            kind: 'list',
            fields: { name, status: 'not_started', colour },
          }));
      saving = false;
      if (answer.ok) return end((answer.value as { id: string }).id);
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
      this.#head.replaceChildren();
      void this.show(at);
    };
    const field = h('input', {
      class: 'field',
      type: 'text',
      maxlength: 255,
      value: list?.name ?? '',
      'aria-label': t.listName,
      placeholder: t.listName,
      'data-list': list?.id ?? '',
      keydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing)
          return end(list?.id ?? 'open');
        onEnter(() => void save())(event);
      },
      ...(list && { blur: () => void save() }),
    });
    this.#head.replaceChildren(
      h(
        'div',
        { class: 'head list-head' },
        field,
        !list && button(t.add, () => void save(), { kind: 'main' })
      ),
      message
    );
    field.focus();
    field.select();
  }

  #row(task: ListedTask): HTMLElement {
    return taskRow(task, this.#page, {
      // Its name is above the rows already.
      lists: this.#lists.filter(({ id }) => id !== this.#at),
      chosen: this.#panel?.id ?? null,
      open: (id) => void this.open(id),
      tick: (one, done) => void this.#tick(one, done),
    });
  }

  #drawTasks(tasks: ListedTask[]): void {
    const { t } = this.#page;
    const now = this.#page.now();
    if (this.#at === 'new') return this.#rows.replaceChildren();
    const more =
      tasks.length >= MOST_ROWS &&
      h('p', { class: 'quiet empty' }, t.more(MOST_ROWS));
    if (this.#at === 'done')
      return redraw(
        this.#rows,
        tasks.length === 0
          ? h('p', { class: 'quiet empty' }, t.nothingDone)
          : h('ul', { class: 'rows' }, ...tasks.map((one) => this.#row(one))),
        more
      );
    const groups: [string, ListedTask[], boolean][] = [
      [t.late, [], true],
      [t.today, [], false],
      [t.later, [], false],
      [t.noDate, [], false],
    ];
    for (const task of tasks) {
      const at =
        task.end === null
          ? 3
          : isLate(task, now)
            ? 0
            : daysBetween(now, new Date(task.end)) === 0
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
            h('ul', { class: 'rows' }, ...some.map((one) => this.#row(one)))
          )
        ),
      more
    );
  }

  #drawTrash(rows: TrashRow[]): void {
    const { t, language } = this.#page;
    const now = this.#page.now();
    const when = (at: Date) => {
      const ago = daysBetween(at, now);
      if (ago === 0) return t.deletedToday;
      if (ago === 1) return t.deletedYesterday;
      return t.deletedOn(shortDate(at, language, now));
    };
    const kinds = { list: 'list', task: 'tasks', event: 'calendar' } as const;
    redraw(
      this.#rows,
      h('p', { class: 'quiet' }, rows.length > 0 ? t.trashKept : t.trashEmpty),
      rows.length > 0 &&
        h(
          'section',
          { class: 'group' },
          h(
            'ul',
            { class: 'rows' },
            ...rows.map(({ kind, id, name, deleted_at }) =>
              h(
                'li',
                { class: 'task' },
                icon(kinds[kind]),
                h('span', { class: 'name name-only' }, name || t.noTitle),
                h(
                  'span',
                  { class: 'facts' },
                  h('span', { class: 'list' }, when(new Date(deleted_at)))
                ),
                button(t.putBack, () => void this.#putBack(kind, id), {
                  'aria-label': `${t.putBack}: ${name || t.noTitle}`,
                  'data-key': id,
                })
              )
            )
          )
        ),
      rows.length >= MOST_ROWS &&
        h('p', { class: 'quiet empty' }, t.more(MOST_ROWS))
    );
  }

  async #putBack(kind: string, id: string): Promise<void> {
    await ask('bringBack', { kind, id });
    await this.refresh();
  }

  async #tick(task: ListedTask, done: boolean): Promise<void> {
    const { id, name } = task;
    const answer = await ask('done', { id, done });
    if (!answer.ok) {
      this.#undo.failed(answer.why, name, () => void this.#tick(task, done));
      return this.refresh();
    }
    if (done)
      this.#undo.show(this.#page.t.isDone(name), async () => {
        await ask('done', { id, done: false });
        await this.refresh();
      });
    await this.refresh();
  }

  async #remove(
    kind: 'task' | 'list',
    id: string,
    name: string
  ): Promise<void> {
    // What was typed last goes into the trash with it.
    if (kind === 'task') await this.#panel?.save();
    const answer = await ask('remove', { kind, id });
    if (!answer.ok) {
      const again = () => void this.#remove(kind, id, name);
      return this.#undo.failed(answer.why, name, again);
    }
    if (kind === 'task' || this.#panel) this.#drop();
    const { t } = this.#page;
    const tasks = Number(answer.value);
    const text = tasks > 0 ? t.listInTrash(name, tasks) : t.inTrash(name);
    this.#undo.show(text, async () => {
      await ask('bringBack', { kind, id });
      await this.refresh();
    });
    if (kind === 'list') this.#at = 'open';
    await this.refresh();
  }
}

import { AddTask } from './addtask.ts';
import { isLate, taskRow } from './taskrow.ts';
import { watchDraft } from './draft.ts';
import type { SideEvent } from '../shared/side/list.ts';
import type { Answer } from '../main/this-mac/calls.ts';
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
import { daysBetween, shortDate } from './dates.ts';
import {
  button,
  h,
  icon,
  iconButton,
  KIND_ICONS,
  onEnter,
  redraw,
} from './dom.ts';
import { type Panel, taskPanel } from './panel.ts';
import { MOST, Room } from './room.ts';
import { notSaved } from './saver.ts';
import { SyncBar } from './syncbar.ts';
import { syncText } from './synctext.ts';
import { isFixed, tasksSide } from './tasklists.ts';
import type { Undo } from './undo.ts';

/** As many as the app sends at once. */
const MOST_ROWS = 2_000;
const LIST_COLOURS = ['BLUE', 'GREEN', 'PURPLE', 'ORANGE', 'RED', 'GRAY'];

export { AddTask, taskRow };

export class Tasks implements View {
  readonly sync: SyncBar;
  /** "open", "done", "trash", "new" or the ID of a list. */
  #at = 'open';
  #lists: ListRow[] = [];
  #panel: Panel | null = null;
  readonly #page: Page;
  readonly #undo: Undo;
  readonly #add: AddTask;
  /** A name that somebody was writing when its workspace went away. */
  readonly #left = h('div', { hidden: true });
  readonly #head = h('div', null);
  readonly #rows = h('div', null);
  readonly #scroll: HTMLElement;
  readonly #top: HTMLElement;
  readonly #work: HTMLElement;
  /** Only the last question counts when several are on their way. */
  #round = 0;
  #opening = 0;
  /** Its workspace may not be looked at now. */
  #isCovered = false;
  /** Somebody is on the way out of it. */
  #isHeld = false;
  /** Counts how often all that was on the screen had to go. */
  #wiped = 0;
  /** Where the lists on the screen are kept, as the bar said it. */
  #place: string | null | undefined;

  constructor(page: Page, undo: Undo) {
    this.#page = page;
    this.#undo = undo;
    const { t } = page;
    this.#add = new AddTask(page, () => void this.refresh());
    this.sync = new SyncBar(page, this);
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
      this.#left,
      this.#head,
      this.#add.root,
      this.#rows
    );
    this.#work = h(
      'div',
      { class: 'work tasks' },
      h(
        'main',
        { class: 'content' },
        this.sync.root,
        this.#scroll,
        undo.place('tasks')
      )
    );
  }

  parts(): HTMLElement[] {
    return [this.#top, this.#work];
  }

  get openId(): string | null {
    return this.#panel?.id ?? null;
  }

  cover(is: boolean): void {
    if (is && !this.#isCovered) this.#wipe();
    this.#isCovered = is;
    this.#add.shut(is);
    if (is) this.#add.root.hidden = !this.#add.hasDraft;
    if (!this.#panel || this.#panel.root.hidden === is) return;
    this.#panel.root.hidden = is;
    // What was typed when it closed goes out now.
    if (!is) void this.#panel.save();
  }
  /** While the server is asked, nothing new may begin in here. */
  hold(is: boolean): void {
    if (is === this.#isHeld) return;
    this.#isHeld = is;
    this.#round++;
    this.#opening++;
    for (const part of [this.#scroll, this.#top, this.#panel?.root])
      if (part) part.inert = is;
  }
  forget(): void {
    this.#undo.hide();
    this.#wipe();
  }
  /** Whether an answer still belongs to what is on the screen. */
  #here(): () => boolean {
    const [{ place }, wiped] = [this.sync, this.#wiped];
    return () => this.sync.place === place && this.#wiped === wiped;
  }

  /**
   * All that came from the workspace leaves the screen at once, and no answer
   * that is still on its way brings it back. Only the person's own words stay.
   */
  #wipe(): void {
    this.#wiped++;
    this.#round++;
    this.#opening++;
    const name = this.#unfinishedName()?.value;
    if (name) this.#leaveName(name);
    this.#lists = [];
    this.#add.wipe();
    if (this.#at === 'new') this.#at = 'open';
    this.#head.replaceChildren();
    this.#rows.replaceChildren();
    if (this.#work.isConnected) this.#drawSide({ open: 0, done: 0 });
  }

  #leaveName(name: string): void {
    const { t, language } = this.#page;
    const { nameAway, discard } = syncText(language);
    const drop = () => {
      row.remove();
      this.#left.hidden = !this.#left.querySelector('strong');
    };
    const row = h(
      'div',
      { class: 'not-saved', role: 'alert' },
      h('p', null, h('strong', null, name), nameAway),
      h(
        'div',
        null,
        button(t.copyText, () => void ask('copyText', { text: name })),
        button(discard, drop)
      )
    );
    this.#left.append(row);
    this.#left.hidden = false;
  }

  #drawSide(counts: { open: number; done: number }): void {
    const [lists, at] = [this.#lists, this.#at];
    this.#page.side(tasksSide({ lists, counts, at }, this.#page.t));
  }

  canUpdate(): boolean {
    const isDone = this.#left.hidden && !this.#unfinishedName();
    return !this.#panel && this.#add.canUpdate() && isDone;
  }

  async save(): Promise<boolean> {
    const saved = (await this.#panel?.save()) ?? true;
    const isAdded = await this.#add.add();
    return isAdded && saved && this.#left.hidden && !this.#unfinishedName();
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
    if (this.#isHeld) return;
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
    if (this.#isHeld) return;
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
    const isHere = this.#here();
    void this.show(list.id).then(() => {
      if (!isHere() || this.#isCovered || this.#isHeld) return;
      // As it is now, and not as it was when the menu opened.
      const now = this.#lists.find(({ id }) => id === list.id);
      if (now && this.#at === now.id && !this.#head.querySelector('input'))
        this.#nameField(now);
    });
  }

  /** A new task goes to the list that is showing, or where all are. */
  async #begin(): Promise<void> {
    if (this.#at !== 'open' && isFixed(this.#at)) await this.show('open');
    this.#add.focus();
  }

  async open(id: string): Promise<void> {
    if (this.#isHeld || this.#isCovered) return;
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
    this.#opening++;
    const id = this.#panel?.id;
    if (!id || !(await this.#leave())) return;
    await this.refresh();
    const row = this.#rows.querySelector<HTMLElement>(`[data-key="${id}"]`);
    row?.focus();
  }

  async refresh(): Promise<void> {
    if (this.#isHeld) return;
    if (this.#isCovered) {
      this.#add.root.hidden = !this.#add.hasDraft;
      // It may have been shut while another screen was in front.
      return this.#drawSide({ open: 0, done: 0 });
    }
    const round = ++this.#round;
    const at = this.#at;
    const { place } = this.sync;
    const rows = ['new', 'trash'].includes(at)
      ? []
      : read<ListedTask[]>('tasks', { show: at }, []);
    const [lists, counts, tasks, trash] = await Promise.all([
      read<ListRow[]>('lists', {}, []),
      read('counts', {}, { open: 0, done: 0 }),
      rows,
      at === 'trash' ? read<TrashRow[]>('trash', {}, []) : [],
    ]);
    if (round !== this.#round || place !== this.sync.place) return;
    this.#lists = lists;
    this.#place = place;
    this.sync.know(lists);
    const isList = lists.some(({ id }) => id === at);
    // The list was deleted, or is part of another planner.
    if (!isList && !isFixed(at)) return this.show('open');
    this.#drawSide(counts);
    this.#add.root.hidden = at !== 'open' && !isList;
    this.#add.update(lists, isList ? at : null, place);
    this.#drawHead(lists.find(({ id }) => id === at));
    if (at === 'trash') this.#drawTrash(trash);
    else this.#drawTasks(tasks);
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
          { kind: 'plain danger', 'data-key': 'delete' }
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
    const place = this.#place;
    const id = crypto.randomUUID();
    /** What the first try said. Each later one says the same again. */
    let first: { name: string; status: string; colour: string } | null = null;
    /** The last new name, if nobody knows whether it was saved. */
    let unsure: string | null = null;
    const add = (fields: object) =>
      ask('add', {
        ...{ kind: 'list', id, fields },
        ...(place !== undefined && { place }),
      });
    const message = h('p', { class: 'quiet empty', role: 'alert' });
    const room = new Room(t, MOST.listName, () => end(target ?? 'open'));
    /** The store looks at the name without the spaces around it. */
    const fits = () => room.fitsIn(message, field.value.trim());
    const save = async (): Promise<void> => {
      const name = field.value.trim();
      if (field.readOnly || this.#head.querySelector('input') !== field) return;
      const original = field.dataset.original ?? '';
      if (target && name === original && unsure === null) return end(target);
      if (!name || !fits()) return;
      const current = watchDraft(
        () => this.#head.querySelector('input'),
        () => revision
      );
      const sent = field.value;
      field.readOnly = true;
      const isNew = !target;
      let answer: Answer;
      if (target) {
        // Back to the old name: then the other one is what has to go.
        const seen = name === original ? (unsure ?? original) : original;
        await this.sync.saw(target, seen);
        const fields = { name };
        answer = await ask('change', { kind: 'list', id: target, fields });
        if (answer.ok) unsure = null;
        else if (answer.why === 'failed') unsure = name;
      } else {
        const colour =
          LIST_COLOURS[this.#lists.length % LIST_COLOURS.length] ?? 'BLUE';
        const isAgain = first !== null && first.name !== name;
        first ??= { name, status: 'not_started', colour };
        answer = await add(first);
        // A clear no: nothing was saved under the first name.
        if (isAgain && !answer.ok && answer.why !== 'failed') {
          first = { ...first, name };
          answer = await add(first);
        }
        if (!answer.ok && answer.why !== 'failed') first = null;
      }
      field.readOnly = false;
      if (this.#head.querySelector('input') !== field) return;
      if (answer.ok) {
        target = (answer.value as { id: string }).id;
        // Not the name that it has now: somebody else may have changed it.
        const said = isNew && first ? first.name : name;
        field.setAttribute('data-original', said);
        if (!current() || sent !== field.value) return;
        // An earlier try was saved after all, with the name it had then.
        if (said !== name) return save();
        end(target);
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
      tasks.length === 0 &&
        h(
          'p',
          { class: 'quiet empty' },
          this.sync.isElsewhere ? t.nothingToDoThere : t.nothingToDo
        ),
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
    redraw(
      this.#rows,
      h(
        'p',
        { class: 'quiet' },
        rows.length === 0
          ? t.trashEmpty
          : this.sync.isElsewhere
            ? t.trashThere
            : t.trashKept
      ),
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
                icon(KIND_ICONS[kind] ?? 'file'),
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
    const isHere = this.#here();
    const answer = await ask('done', { id, done });
    if (!isHere()) return this.refresh();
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
    const isHere = this.#here();
    const answer = await ask('remove', { kind, id });
    if (affected) panel.root.inert = false;
    if (!isHere()) return this.refresh();
    if (!answer.ok) {
      const again = () => void this.#remove(kind, id, name);
      return this.#undo.failed(answer.why, name, again);
    }
    if (affected && current()) this.#drop();
    const { t } = this.#page;
    const tasks = Number(answer.value);
    const text = tasks > 0 ? t.listInTrash(name, tasks) : t.inTrash(name);
    this.#undo.show(text, async () => {
      await ask('bringBack', { kind, id });
      await this.refresh();
    });
    if (id === this.#at) this.#at = 'open';
    await this.refresh();
  }
}

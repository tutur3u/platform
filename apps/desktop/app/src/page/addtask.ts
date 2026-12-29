import { ask, type ListRow, type Page } from './api.ts';
import { dueAt } from './dates.ts';
import { button, choice, h, icon, onEnter } from './dom.ts';
import { watchDraft } from './draft.ts';
import { priorityOptions } from './panel.ts';
import { MOST, Room } from './room.ts';
import { notSaved } from './saver.ts';
import { syncText } from './synctext.ts';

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
  readonly #away = h('div', { hidden: true });
  readonly #room: Room;
  readonly #line: HTMLElement;
  readonly #more = h('span', { hidden: true });
  readonly #due: HTMLInputElement;
  #lists: ListRow[] = [];
  /** The one now showing, or null. */
  #list: string | null = null;
  /** What the person chose instead. */
  #chosen: string | null = null;
  /** Where a task that somebody writes now is going. */
  #goal: string | null = null;
  /** Its workspace may not be looked at now. */
  #isShut = false;
  #choice: HTMLElement = h('span', null);
  #priority = '';
  #adding = false;
  /**
   * Somebody writes a task here. Not read from the page: while another screen
   * shows, all of this is out of the document, and the task is still there.
   */
  #isOpen = false;
  /** Where its lists are kept. Undefined in an app that has one place only. */
  #place: string | null | undefined;
  /** The same one each time that this task is tried again. */
  #id: string | null = null;
  /**
   * What the first try said. Its answer may have got lost, so each later one
   * says the same again, and what is new since then is a change of its own.
   */
  #sent: Record<string, unknown> | null = null;
  /** Changed after that, and nobody knows whether it was saved. */
  readonly #unsure = new Set<string>();

  constructor(page: Page, added: () => void) {
    this.#page = page;
    this.#added = added;
    const { t } = page;
    this.#room = new Room(t, MOST.taskName);
    this.#name = h('input', {
      type: 'text',
      'aria-label': t.addTask,
      placeholder: t.addTask,
      input: () => {
        this.#fits();
        this.#showMore();
        // Nothing is left that belongs to a place which is no longer here.
        if (!this.#away.hidden && !this.#isOpen) {
          this.#away.hidden = true;
          this.#added();
        }
      },
      keydown: onEnter(() => void this.add()),
    });
    this.#due = h('input', {
      class: 'field',
      type: 'date',
      max: '9999-12-30',
      'aria-label': t.due,
    });
    this.#line = h('div', { class: 'add' }, icon('plus'), this.#name);
    this.root.append(this.#line, this.#message, this.#away);
  }

  /** `list`: the one now showing, or null. `place`: where all of them are. */
  update(lists: ListRow[], list: string | null, place?: string | null): void {
    const isOpen = this.#isOpen;
    if (this.#isShut) return;
    if (!isOpen && this.#place !== place) this.#clear();
    if (!isOpen || this.#place === undefined) this.#place = place;
    // What somebody types here stays with the place and the list where they
    // began it, or it is not added at all.
    if (isOpen && this.#place !== place) {
      this.wipe();
      return this.#sayAway('draftAway');
    }
    if (isOpen && place && lists.length === 0) return;
    if (list !== this.#list && !isOpen) this.#chosen = null;
    const names = () =>
      JSON.stringify(this.#lists.map(({ id, name }) => [id, name]));
    const before = [this.#goesTo(), names()].join();
    // Somebody went to another list with it, and has not chosen one in there.
    if (isOpen && list && list !== this.#list && !this.#chosen)
      this.#goal = list;
    this.#lists = lists;
    this.#list = list;
    // There was none at all when somebody began to write. And on this Mac only
    // the person deletes one, so the task goes to the list that is showing.
    if (isOpen && (this.#goal === null || (!place && !this.#goesTo())))
      this.#goal = list ?? firstList(lists)?.id ?? null;
    const isGone = isOpen && lists.length > 0 && this.#goesTo() === null;
    this.#sayAway(isGone ? 'listAway' : null);
    // The other fields stay as they are: somebody is filling them in.
    if (isOpen && before !== [this.#goesTo(), names()].join())
      this.#drawChoice();
  }

  /** Nothing that came from its workspace may stay. The person's words do. */
  shut(is: boolean): void {
    if (is === this.#isShut) return;
    this.#isShut = is;
    if (is) this.wipe();
    this.#sayAway(is && this.hasDraft ? 'draftShut' : null);
  }
  get hasDraft(): boolean {
    return this.#isOpen || this.#name.value !== '';
  }
  wipe(): void {
    this.#lists = [];
    this.#list = null;
    if (this.#isOpen) this.#drawChoice();
    // Nobody writes one, so the next task may be somebody else's.
    else this.#clear();
  }

  #sayAway(what: 'draftAway' | 'draftShut' | 'listAway' | null): void {
    this.#away.hidden = what === null;
    if (what === null) return this.#away.replaceChildren();
    const { t, language } = this.#page;
    const copy = () => void ask('copyText', { text: this.#name.value });
    this.#away.replaceChildren(
      h(
        'div',
        { class: 'not-saved', role: 'alert' },
        h('p', null, syncText(language)[what]),
        h('div', null, button(t.copyText, copy))
      )
    );
  }

  /** Null: its list is no longer there, and nobody has chosen another one. */
  #goesTo(): string | null {
    if (!this.#isOpen) return this.#list ?? firstList(this.#lists)?.id ?? null;
    return this.#lists.some(({ id }) => id === this.#goal) ? this.#goal : null;
  }

  #drawChoice(): void {
    const before = this.#choice;
    const goal = this.#goesTo();
    const all = this.#lists.map(({ id, name }): [string, string] => [id, name]);
    this.#choice = choice(
      goal === null ? [['', '…'], ...all] : all,
      goal ?? '',
      (value) => {
        if (!value) return;
        this.#chosen = value;
        this.#goal = value;
        this.#sayAway(null);
        if (goal === null) this.#drawChoice();
      },
      {
        'aria-label': this.#page.t.list,
        hidden: this.#lists.length === 0,
      }
    );
    before.replaceWith(this.#choice);
  }

  /** A name that is too long stays in the field, and a message says so. */
  #fits(): boolean {
    const fits = this.#room.fitsIn(this.#message, this.#name.value);
    if (this.#room.message.isConnected) this.#message.hidden = fits;
    return fits;
  }

  focus(): void {
    this.#name.focus();
  }

  canUpdate(): boolean {
    return (
      !this.#adding &&
      !this.#name.value &&
      !this.#due.value &&
      !this.#priority &&
      !this.#chosen
    );
  }

  /** True when nothing is left to add. */
  async add(): Promise<boolean> {
    const name = this.#name.value;
    if (!name.trim()) return true;
    if (this.#adding || !this.#fits() || !this.#away.hidden) return false;
    const list = this.#goesTo();
    // It had one, and nobody knows now whether that is still there.
    if (this.#goal !== null && list === null) return false;
    this.#adding = true;
    this.#id ??= crypto.randomUUID();
    const id = this.#id;
    const fields: Record<string, unknown> = {
      name,
      description: '',
      list,
      priority: this.#priority || null,
      start: null,
      end: dueAt(this.#due.value, ''),
      completed: null,
    };
    const current = watchDraft(
      () => this.root,
      () =>
        JSON.stringify([
          this.#name.value,
          this.#due.value,
          this.#chosen,
          this.#priority,
        ])
    );
    this.root.inert = true;
    const place = this.#place;
    const send = (said: Record<string, unknown>) =>
      ask('add', {
        ...{ kind: 'task', id, fields: said },
        ...(place !== undefined && { place }),
      });
    const first = this.#sent ?? fields;
    this.#sent = first;
    let answer = await send(first);
    // Also what is back to the first words, if other ones may be saved now.
    const newer = Object.entries(fields).filter(
      ([field, value]) => value !== first[field] || this.#unsure.has(field)
    );
    if (answer.ok && newer.length > 0) {
      const changes = Object.fromEntries(newer);
      for (const field of Object.keys(changes)) this.#unsure.add(field);
      answer = await ask('change', { kind: 'task', id, fields: changes });
    } else if (!answer.ok && answer.why !== 'failed') {
      // A clear no: nothing was saved, so the task may begin anew.
      this.#sent = null;
      this.#unsure.clear();
      if (newer.length > 0) {
        this.#sent = fields;
        answer = await send(fields);
        if (!answer.ok && answer.why !== 'failed') this.#sent = null;
      }
    }
    this.root.inert = false;
    this.#adding = false;
    if (!current()) return false;
    this.#message.hidden = answer.ok;
    if (!answer.ok) {
      const { t } = this.#page;
      const again = () => void this.add();
      this.#message.replaceChildren(notSaved(t, answer.why, () => name, again));
      return false;
    }
    this.#clear();
    this.#added();
    return true;
  }

  /** Nothing of this task is left for the next one, whoever writes that. */
  #clear(): void {
    this.#name.value = '';
    this.#due.value = '';
    this.#chosen = null;
    this.#goal = null;
    this.#priority = '';
    this.#hideMore();
  }

  /** The field is empty. What comes next is another task. */
  #hideMore(): void {
    this.#isOpen = false;
    this.#id = null;
    this.#sent = null;
    this.#unsure.clear();
    // Its buttons still know the name of the task that was not saved.
    this.#message.hidden = true;
    this.#message.replaceChildren();
    this.#line.classList.remove('open');
    for (const child of [...this.#line.children].slice(2)) child.remove();
    this.#more.remove();
  }

  #showMore(): void {
    if (!this.#name.value.trim()) return this.#hideMore();
    if (this.#isOpen) return;
    const { t } = this.#page;
    this.#line.classList.add('open');
    this.#goal = this.#chosen ?? this.#goesTo();
    this.#isOpen = true;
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
    this.#drawChoice();
  }
}

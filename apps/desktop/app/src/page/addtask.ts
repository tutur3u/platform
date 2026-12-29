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
  #choice: HTMLElement = h('span', null);
  #priority = '';
  #adding = false;
  /** Where its lists are kept. Undefined in an app that has one place only. */
  #place: string | null | undefined;
  /** The same one each time that this task is tried again. */
  #id: string | null = null;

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
        if (!this.#away.hidden && !this.#more.isConnected) {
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
    const isOpen = this.#more.isConnected;
    if (!isOpen || this.#place === undefined) this.#place = place;
    // What somebody types here stays with the place and the list where they
    // began it, or it is not added at all.
    const isAway = isOpen && this.#place !== place;
    if (isAway && this.#away.hidden) this.#sayAway();
    this.#away.hidden = !isAway;
    if (isAway || (isOpen && place && lists.length === 0)) {
      this.#chosen ??= this.#goesTo();
      return;
    }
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

  #sayAway(): void {
    const { t, language } = this.#page;
    const copy = () => void ask('copyText', { text: this.#name.value });
    this.#away.replaceChildren(
      h(
        'div',
        { class: 'not-saved', role: 'alert' },
        h('p', null, syncText(language).draftAway),
        h('div', null, button(t.copyText, copy))
      )
    );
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
    this.#adding = true;
    const isAgain = this.#id !== null;
    this.#id ??= crypto.randomUUID();
    const id = this.#id;
    const fields = {
      name,
      description: '',
      list: this.#goesTo(),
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
    let answer = await ask('add', {
      ...{ kind: 'task', id, fields },
      ...(place !== undefined && { place }),
    });
    // The first try may have been saved after all, with what it said then.
    if (answer.ok && isAgain)
      answer = await ask('change', { kind: 'task', id, fields });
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
    this.#id = null;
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

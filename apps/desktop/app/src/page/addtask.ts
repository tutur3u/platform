import { ask, type ListedTask, type ListRow, type Page } from './api.ts';
import { dueAt } from './dates.ts';
import { button, choice, h, icon, iconButton, onEnter } from './dom.ts';
import { watchDraft } from './draft.ts';
import { priorityOptions } from './panel.ts';
import { pickTask } from './picktask.ts';
import { MOST, Room } from './room.ts';
import { notSaved } from './saver.ts';
import { cue } from './sound.ts';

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
  /** The task that the new one goes below. */
  #parent: ListedTask | null = null;
  readonly #below = h('span', { class: 'below-of' });
  #priority = '';
  #adding = false;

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
      },
      keydown: (event: KeyboardEvent) => {
        const needsCommand = page.choices()['tasks.sendKey'] === 'cmd-enter';
        if (needsCommand && !event.metaKey && !event.ctrlKey) return;
        onEnter(() => void this.#send())(event);
      },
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
    const beside = this.#parent?.list;
    return chosen ?? beside ?? this.#list ?? firstList(this.#lists)?.id ?? null;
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

  #setParent(parent: ListedTask | null): void {
    this.#parent = parent;
    const { t } = this.#page;
    const text = parent ? t.partOf(parent.name) : t.partOfOther;
    this.#below.replaceChildren(
      button(text, () => void this.#pickParent(), { kind: 'plain part-of' }),
      ...(parent
        ? [iconButton(t.makeOwn, 'x', () => this.#setParent(null))]
        : [])
    );
    this.#drawChoice();
  }

  async #pickParent(): Promise<void> {
    const { t } = this.#page;
    const parent = await pickTask(
      this.#page,
      t.whichParentOfNew,
      null,
      'parent'
    );
    if (!parent || !this.#more.isConnected) return;
    this.#setParent(parent);
    this.#name.focus();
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
      !this.#chosen &&
      !this.#parent
    );
  }

  /** An explicit discard on Home must also drop the hidden fields and any failed-save action. */
  discardDraft(): boolean {
    if (this.#adding) return false;
    this.#name.value = '';
    this.#due.value = '';
    this.#chosen = null;
    this.#parent = null;
    this.#priority = '';
    this.#hideMore();
    this.#message.replaceChildren();
    this.#message.hidden = true;
    return true;
  }

  /** Somebody sends it. When the app ends, `add` alone does it, in silence. */
  async #send(): Promise<void> {
    const isTask = this.#name.value.trim() !== '';
    const isAdded = await this.add();
    // While it was being saved, the field could not hold the keyboard. Whoever
    // went on to something else meanwhile stays there.
    const { activeElement, body } = document;
    if (this.root.isConnected && (activeElement ?? body) === body)
      this.#name.focus();
    if (isAdded && isTask) cue(this.#page, 'create');
  }

  /** True when nothing is left to add. */
  async add(): Promise<boolean> {
    const name = this.#name.value;
    if (!name.trim()) return true;
    if (this.#adding || !this.#fits()) return false;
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
    const current = watchDraft(
      () => this.root,
      () =>
        JSON.stringify([
          this.#name.value,
          this.#due.value,
          this.#chosen,
          this.#parent?.id,
          this.#priority,
        ])
    );
    this.root.inert = true;
    const answer = await ask('add', {
      kind: 'task',
      fields,
      ...(this.#parent && { parent: this.#parent.id }),
    });
    this.root.inert = false;
    this.#adding = false;
    if (!current()) return false;
    this.#message.hidden = answer.ok;
    if (!answer.ok) {
      const { t } = this.#page;
      const again = () => void this.#send();
      this.#message.replaceChildren(notSaved(t, answer.why, () => name, again));
      return false;
    }
    this.discardDraft();
    const { isFirst } = (answer.value ?? {}) as { isFirst?: boolean };
    if (isFirst) {
      this.#message.hidden = false;
      this.#message.replaceChildren(
        h('p', { class: 'quiet', role: 'status' }, this.#page.t.noOlder)
      );
    }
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
    this.#setParent(this.#parent);
    this.#line.append(
      this.#choice,
      this.#below,
      this.#due,
      choice(
        priorityOptions(t),
        this.#priority,
        (value) => {
          this.#priority = value;
        },
        { 'aria-label': t.priority }
      ),
      button(t.add, () => void this.#send(), { kind: 'main' }),
      this.#more
    );
  }
}

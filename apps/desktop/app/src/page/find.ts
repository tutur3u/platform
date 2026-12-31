import type { Found } from '../main/this-mac/search.ts';
import type { Kind } from '../main/this-mac/store.ts';
import { ask, type ListRow, type Page, read } from './api.ts';
import { clock, daysBetween, fromIso, hasDueTime, shortDate } from './dates.ts';
import { h, icon, iconButton, KIND_ICONS, onEnter, redraw } from './dom.ts';

/** While somebody still types, nothing is asked. */
const WAIT_MS = 150;
/** The search gives no more than this. */
const MOST_FOUND = 50;

/** The field on Home that finds tasks, events and lists on this Mac. */
export class Find {
  readonly root: HTMLElement;
  readonly results = h('section', { class: 'found', hidden: true });
  readonly #page: Page;
  readonly #changed: (isOn: boolean) => void;
  readonly #field: HTMLInputElement;
  readonly #clear: HTMLButtonElement;
  readonly #said = h('p', { class: 'quiet', role: 'status' });
  readonly #rows = h('div', null);
  #found: Found[] = [];
  /** The text that the results on the screen belong to. */
  #shown = '';
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Only the last question counts when several are on their way. */
  #round = 0;

  constructor(page: Page, changed: (isOn: boolean) => void) {
    this.#page = page;
    this.#changed = changed;
    const { t } = page;
    const enter = onEnter(() => void this.#openFirst());
    this.#field = h('input', {
      type: 'text',
      placeholder: t.find,
      'aria-label': t.find,
      maxlength: 200,
      autocomplete: 'off',
      spellcheck: 'false',
      input: () => this.#typed(),
      keydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing) this.clear();
        else enter(event);
      },
    });
    this.#clear = iconButton(
      t.findClear,
      'x',
      () => {
        this.clear();
        this.#field.focus();
      },
      { hidden: true }
    );
    this.root = h(
      'search',
      { class: 'add find' },
      icon('search'),
      this.#field,
      this.#clear
    );
    this.results.setAttribute('aria-label', t.findResults);
    this.results.append(this.#said, this.#rows);
  }

  get #text(): string {
    return this.#field.value.trim();
  }

  clear(): void {
    this.#field.value = '';
    this.#typed();
  }

  #typed(): void {
    clearTimeout(this.#timer);
    const isOn = this.#text !== '';
    this.#clear.hidden = this.#field.value === '';
    if (isOn) {
      // What is on the page stays until there is an answer to show.
      this.#timer = setTimeout(() => void this.refresh(), WAIT_MS);
      return;
    }
    this.#show(false);
    this.#round += 1;
    this.#shown = '';
    this.#found = [];
    this.#said.textContent = '';
    this.#rows.replaceChildren();
  }

  #show(isOn: boolean): void {
    this.#changed(isOn);
    this.results.hidden = !isOn;
  }

  /** Asks again, because an entry may have changed since. */
  async refresh(): Promise<void> {
    clearTimeout(this.#timer);
    const typed = this.#text;
    if (typed === '') return;
    const round = ++this.#round;
    const [answer, lists] = await Promise.all([
      ask('search', { typed }),
      read<ListRow[]>('lists', {}, []),
    ]);
    if (round !== this.#round) return;
    const { t } = this.#page;
    if (!answer.ok) {
      this.#found = [];
      this.#shown = '';
      this.#said.textContent = t.findFailed;
      this.#show(true);
      return this.#rows.replaceChildren();
    }
    // Null: another search has begun, and its answer is on the way.
    if (!answer.value) return;
    this.#found = answer.value as Found[];
    this.#shown = typed;
    this.#draw(lists);
    this.#show(true);
  }

  /** Enter may come before the results do. */
  async #openFirst(): Promise<void> {
    const typed = this.#text;
    if (this.#shown !== typed) await this.refresh();
    const [first] = this.#found;
    if (first && this.#shown === typed && this.#text === typed)
      this.#open(first);
  }

  #open({ kind, id }: Found): void {
    if (kind === 'list') this.#page.showList(id);
    // The other kinds have no screen here yet.
    else if (kind === 'task' || kind === 'event') this.#page.open(kind, id);
  }

  #draw(lists: ListRow[]): void {
    const { t } = this.#page;
    const count = this.#found.length;
    const some = count < MOST_FOUND ? t.foundCount(count) : t.more(MOST_FOUND);
    const said = count === 0 ? t.foundNothing : some;
    // The same words again would be read out again.
    if (this.#said.textContent !== said) this.#said.textContent = said;
    redraw(
      this.#rows,
      count > 0 &&
        h(
          'ul',
          { class: 'rows' },
          ...this.#found.map((one) => this.#row(one, lists))
        )
    );
  }

  #row(one: Found, lists: ListRow[]): HTMLElement {
    const { t } = this.#page;
    const { id, name, line, partOf, completed } = one;
    const more = [partOf && t.partOf(partOf), line].filter(Boolean).join(' · ');
    // What another app keeps has no word of its own on these screens.
    const kind = one.kind in KIND_ICONS ? (one.kind as Kind) : 'note';
    const isDone = completed !== null;
    const list = lists.find((row) => row.id === one.list);
    const date = this.#date(one);
    return h(
      'li',
      { class: isDone ? 'done' : null },
      h(
        'button',
        { type: 'button', 'data-key': id, click: () => this.#open(one) },
        icon(KIND_ICONS[kind]),
        h('span', { class: 'unseen' }, `${t[kind]}: `),
        h(
          'span',
          { class: 'what' },
          h('b', null, name || t.noTitle),
          more !== '' && h('small', null, more)
        ),
        list && h('span', { class: 'list' }, list.name),
        isDone && h('span', null, t.done),
        date !== '' && h('span', null, date)
      )
    );
  }

  /** When an event starts, or when an open task is due. */
  #date({ kind, at, completed }: Found): string {
    if (at === null || completed !== null) return '';
    const { t, language } = this.#page;
    const now = this.#page.now();
    const day = typeof at === 'string' ? fromIso(at) : new Date(at);
    const text =
      daysBetween(now, day) === 0 ? t.today : shortDate(day, language, now);
    const hasTime =
      typeof at === 'number' && (kind === 'event' || hasDueTime(at));
    return hasTime ? `${text}, ${clock(day)}` : text;
  }
}

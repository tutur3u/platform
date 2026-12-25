import { ask, type ListRow, type Page } from './api.ts';
import { button, h, onEnter } from './dom.ts';
import { notSaved } from './saver.ts';

const LIST_COLOURS = ['BLUE', 'GREEN', 'PURPLE', 'ORANGE', 'RED', 'GRAY'];

type Naming = {
  page: Page;
  /** The list that gets another name, or null for a new one. */
  list: ListRow | null;
  /** How many lists there are, for the colour of a new one. */
  count: number;
  /** Nothing is left to name. The list to show next, or "open". */
  done(at: string): void;
};

/** The field for the name of a list. */
export class NameField {
  readonly root: HTMLElement;
  /** The list that is being renamed. */
  readonly id: string | null;
  readonly #options: Naming;
  readonly #field: HTMLInputElement;
  readonly #message = h('p', { class: 'quiet empty', role: 'alert' });
  #last: Promise<boolean> | null = null;
  #isDone = false;
  /** The person had the time to see that it could not be saved. */
  #seen = false;

  constructor(options: Naming) {
    this.#options = options;
    const { list } = options;
    const { t } = options.page;
    this.id = list?.id ?? null;
    this.#field = h('input', {
      class: 'field',
      type: 'text',
      maxlength: 255,
      value: list?.name ?? '',
      'aria-label': t.listName,
      placeholder: t.listName,
      keydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing)
          return this.#end(list?.id ?? 'open');
        onEnter(() => void this.#enter())(event);
      },
      ...(list && { blur: () => void this.save() }),
    });
    this.root = h(
      'div',
      null,
      h(
        'div',
        { class: 'head list-head' },
        this.#field,
        !list && button(t.add, () => void this.#enter(), { kind: 'main' })
      ),
      this.#message
    );
  }

  focus(): void {
    this.#field.focus();
    this.#field.select();
  }

  /** False if there is a name that could not be saved. */
  save(): Promise<boolean> {
    this.#last ??= this.#send().finally(() => {
      this.#last = null;
    });
    return this.#last;
  }

  /** Tries again. Who saw before that it can't be saved may leave anyway. */
  async leave(): Promise<boolean> {
    const seen = this.#seen;
    const saved = await this.save();
    this.#seen = !saved;
    return saved || seen;
  }

  async #enter(): Promise<void> {
    if (await this.save()) return;
    this.#seen = true;
    this.#field.focus();
  }

  async #send(): Promise<boolean> {
    const { count, list, page } = this.#options;
    const name = this.#field.value.trim();
    if (this.#isDone) return true;
    if (list && (!name || name === list.name)) {
      this.#end(list.id);
      return true;
    }
    if (!name) return true;
    const colour = LIST_COLOURS[count % LIST_COLOURS.length];
    const answer = await (list
      ? ask('change', { kind: 'list', id: list.id, fields: { name } })
      : ask('add', {
          kind: 'list',
          fields: { name, status: 'not_started', colour },
        }));
    if (answer.ok) {
      this.#end((answer.value as { id: string }).id);
      return true;
    }
    const { t } = page;
    if (answer.why === 'not-allowed') this.#message.textContent = t.nameTaken;
    else
      this.#message.replaceChildren(
        notSaved(
          t,
          answer.why,
          () => name,
          () => void this.#enter()
        )
      );
    return false;
  }

  #end(at: string): void {
    // A field that goes is left, and must not save what was in it.
    this.#isDone = true;
    this.#options.done(at);
  }
}

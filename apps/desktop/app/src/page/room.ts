import { button, h } from './dom.ts';
import type { Text } from './text.ts';

/**
 * How many characters the store takes: the numbers of `LONGEST` there. No field
 * gets them as `maxlength`, because that cuts a pasted text without a word.
 */
export const MOST = {
  listName: 255,
  taskName: 1024,
  taskDescription: 100_000,
  eventTitle: 255,
  eventDescription: 10_000,
  location: 1024,
} as const;

/** Says that a text is too long, and by how much. The text stays whole. */
export class Room {
  readonly message: HTMLElement;
  readonly #t: Text;
  readonly #most: number;
  readonly #body = h('p', null);

  /** `discard`: puts back what is saved, where something is. */
  constructor(t: Text, most: number, discard?: () => void) {
    this.#t = t;
    this.#most = most;
    this.message = h(
      'div',
      { class: 'not-saved', role: 'status', hidden: true },
      h('p', null, h('strong', null, t.tooLong)),
      this.#body,
      discard && h('div', null, button(t.discard, discard))
    );
  }

  fits(value: string): boolean {
    const over = value.length - this.#most;
    this.message.hidden = over <= 0;
    if (over > 0) this.#body.textContent = this.#t.tooLongText(over);
    return over <= 0;
  }

  /** The same, for a field with one place for all its messages. */
  fitsIn(place: HTMLElement, value: string): boolean {
    const fits = this.fits(value);
    // Put there again on every look, a press on its button would be lost.
    if (!fits && !this.message.isConnected) place.replaceChildren(this.message);
    return fits;
  }
}

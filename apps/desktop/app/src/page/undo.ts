import type { Failure } from '../main/this-mac/calls.ts';
import { button, h } from './dom.ts';
import { notSaved } from './saver.ts';
import type { Text } from './text.ts';

const SHOWN_MS = 8_000;

/** What just happened, with a way back. A row of its own, over no field. */
export class Undo {
  readonly #t: Text;
  readonly #places = new Map<string, HTMLElement>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(t: Text) {
    this.#t = t;
  }

  /** Each screen has a place for the same row. */
  place(name: string): HTMLElement {
    const place = h('div', {
      hidden: true,
      pointerenter: () => clearTimeout(this.#timer),
      focusin: () => clearTimeout(this.#timer),
      pointerleave: () => this.#hideSoon(),
      focusout: () => this.#hideSoon(),
    });
    this.#places.set(name, place);
    return place;
  }

  /** Without `undo`, it only says what happened. */
  show(text: string, undo?: () => Promise<void>): void {
    this.#fill((hide) =>
      h(
        'div',
        { class: 'happened', role: 'status' },
        h('span', null, text),
        undo &&
          button(this.#t.undo, () => {
            hide();
            void undo();
          })
      )
    );
    this.#hideSoon();
  }

  /** The change was refused, so nothing has changed. It stays until read. */
  failed(why: Failure['why'], text: string, again: () => void): void {
    clearTimeout(this.#timer);
    this.#fill((hide) =>
      notSaved(
        this.#t,
        why,
        () => text,
        () => {
          hide();
          again();
        }
      )
    );
  }

  hide(): void {
    clearTimeout(this.#timer);
    for (const place of this.#places.values()) {
      place.hidden = true;
      place.replaceChildren();
    }
  }

  #fill(make: (hide: () => void) => HTMLElement): void {
    for (const place of this.#places.values()) {
      place.replaceChildren(make(() => this.hide()));
      place.hidden = false;
    }
  }

  #hideSoon(): void {
    clearTimeout(this.#timer);
    const failing = [...this.#places.values()].some((place) =>
      place.querySelector('.not-saved')
    );
    if (!failing) this.#timer = setTimeout(() => this.hide(), SHOWN_MS);
  }
}

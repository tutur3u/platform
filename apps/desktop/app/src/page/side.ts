import type { OwnSidebar, SideEvent, SideList } from '../shared/side/list.ts';
import { plainList } from '../shared/side/plain.ts';

/** The list of the screen in front, in the sidebar of the window. */
export class PageSide {
  /** The last ask. Null: nobody has asked, so nothing is sent. */
  #number: number | null = null;
  readonly #side: Pick<OwnSidebar, 'show' | 'onAsk' | 'onEvent'>;

  constructor(
    side: Pick<OwnSidebar, 'show' | 'onAsk' | 'onEvent'>,
    /** The screen sends its list again. */
    asked: () => void,
    done: (event: SideEvent) => void
  ) {
    this.#side = side;
    side.onAsk((number) => {
      this.#number = number ?? null;
      asked();
    });
    // A press on the list of a screen that has gone means nothing here.
    side.onEvent((event, number) => {
      if (number === this.#number) done(event);
    });
  }

  show(list: SideList): void {
    if (this.#number !== null) this.#side.show(plainList(list), this.#number);
  }
}

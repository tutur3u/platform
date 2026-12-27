import type { WebContents } from 'electron';
import type { SideLists, SidePage } from '../side/lists.ts';

type Asked = { senderFrame: Electron.WebFrameMain | null };
/** The row that begins something. No entry has this ID. */
const NEW = 'new';

/**
 * The way from Home, Tasks and Calendar to the sidebar of the window. They are
 * one document, so each list comes with the number of the ask it answers: one
 * that was sent just before another screen came is not taken for that screen.
 */
export class PageSide {
  readonly #lists: SideLists;
  readonly #page: SidePage;
  /** The app in front, as the app itself knows it. The page is not asked. */
  #app: string | null = null;
  /** The document is there, and its planner is not changing. */
  #isReady = false;

  constructor(
    contents: WebContents,
    lists: SideLists,
    /** It comes from the page itself, at its exact address. */
    isOwn: (event: Asked) => boolean
  ) {
    const send = (event: unknown, number: number) => {
      if (this.#isReady && !contents.isDestroyed())
        contents.send('this-mac:side', event, number);
    };
    this.#lists = lists;
    this.#page = {
      isNumbered: true,
      ask: (number) => send(null, number),
      tell(event, number) {
        send(event, number);
        // The name of a new list is written in the page.
        if (event.is === 'open' && event.id === NEW) contents.focus();
      },
    };
    contents.ipc.on('this-mac:side', (event, list, number) => {
      if (this.#isReady && isOwn(event))
        lists.heard(this.#page, this.#app, 'show', list, number);
    });
  }

  /** The screen in front. Null: a message is, or something else. */
  at(screen: string | null): void {
    // Home has no list for the sidebar.
    const app = screen === 'home' ? null : screen;
    this.#app = app;
    this.#lists.at(this.#page, app);
  }

  /** The document goes, or its planner changes. Its list goes first. */
  gone(): void {
    this.#isReady = false;
    this.#lists.gone(this.#page);
  }

  ready(): void {
    this.#isReady = true;
    this.#lists.renew(this.#page);
  }
}

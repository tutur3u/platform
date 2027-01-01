import { keepsHere } from '../../shared/apps/list.ts';
import type { OwnPages } from '../pages/own-pages.ts';

/** What the window has to know of the pages for workspaces. */
export type PlacesInWindow = {
  /** A workspace opens our page of this app, and not the website. */
  opens(app: string): boolean;
  /** The word of the workspace that is chosen now. Null: this Mac. */
  at(word: string | null): void;
  /**
   * Runs once the open page is loaded for the place that is chosen now, and at
   * once if it is already. Not at all if it has to stay where it is.
   */
  turned?(then: () => void): void;
};

/**
 * Whether an app opens our page or the website is decided here and nowhere
 * else. What was typed there is saved before another place is chosen.
 */
export function placedPages(window: {
  places: PlacesInWindow | undefined;
  pages: Pick<OwnPages, 'has' | 'item' | 'save' | 'state'> | null;
  isHere(): boolean;
  isOver(): boolean;
  /** The same for Home, which has its own rules. */
  leaveHome(go: () => void, stay: () => void): void;
  /** Something could not be saved. The page says so itself. */
  show(place: string): void;
}) {
  const { pages, places } = window;
  const isOurs = (app: string | null | undefined): app is string =>
    !!app && places?.opens(app) === true && pages?.has(app) === true;
  const saveFirst = (go: () => void, stay = () => {}): void => {
    if (!pages || pages.state !== 'open' || !isOurs(pages.item)) return go();
    const { item } = pages;
    void pages.save().then((isSaved) => {
      if (window.isOver()) return;
      if (isSaved) return go();
      window.show(`/${item}`);
      stay();
    });
  };
  return {
    /** A workspace opens our page of it, whatever is chosen now. */
    opens: isOurs,
    /** It shows a workspace in our page, or it would. */
    is: (app: string | null | undefined): app is string =>
      !window.isHere() && isOurs(app),
    /** Its page keeps everything on this Mac, whatever place is chosen. */
    keeps: (app: string | null | undefined): boolean =>
      !!app && !(isOurs(app) && !window.isHere()) && keepsHere(app),
    /** What is made in the page in front is saved on this Mac. */
    saves: (isHome: boolean, item: string | null | undefined): boolean =>
      window.isHere() || !(isHome || isOurs(item)),
    saveFirst,
    leave: (go: () => void, stay = () => {}): void =>
      window.leaveHome(() => saveFirst(go, stay), stay),
  };
}

/**
 * The page that is open shows one place, and is loaded anew for the next one.
 * So nothing of a workspace stays in its memory, and nothing is mixed. While
 * something typed is not saved yet, it stays where it is, with its own place.
 */
export function placeTurns(host: {
  opens(app: string): boolean;
  pages(): Pick<OwnPages, 'changed' | 'item' | 'loadAnew' | 'save'> | null;
  changed(): void;
}) {
  let word: string | null | undefined;
  let isOld = false;
  let isSaving = false;
  /** Only the last one that waits. The person has chosen that one instead. */
  let waiting: (() => void) | null = null;
  const end = () => {
    isOld = false;
    const then = waiting;
    waiting = null;
    return then;
  };
  const turn = async () => {
    const pages = host.pages();
    if (!isOld || isSaving) return;
    if (!pages || !host.opens(pages.item)) return end()?.();
    isSaving = true;
    const { item } = pages;
    const isSaved = await pages.save().catch(() => false);
    isSaving = false;
    if (!isSaved) return void (waiting = null);
    const then = end();
    if (pages.item === item) {
      pages.changed('changing');
      pages.loadAnew(item);
    }
    then?.();
  };
  return {
    get word(): string | null {
      return word ?? null;
    },
    turned(then: () => void): void {
      if (isOld) waiting = then;
      else then();
    },
    at(next: string | null): void {
      if (next !== word) {
        // The first one is no change.
        if (word !== undefined) isOld = true;
        word = next;
        host.changed();
      }
      void turn();
    },
  };
}

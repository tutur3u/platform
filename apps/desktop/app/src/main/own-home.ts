import type { Covers } from './covers.ts';
import type { OwnPages } from './pages/own-pages.ts';
import type { Desk } from './this-mac/desk.ts';
import type { PageState } from './this-mac/calls.ts';

/**
 * Home of this Mac is the page that the accounts have, too. It lies over the
 * screens of this Mac, which stay behind it with whatever they have to say. If
 * it can't be opened, the earlier Home of this Mac shows again and says so.
 */
export function ownHome(of: {
  isOn(): boolean;
  pages: Pick<OwnPages, 'state' | 'item' | 'save'> | null;
  isHere(): boolean;
  isGone(): boolean;
  /** The window is gone, or nobody can tell now who is signed in. */
  isOver(): boolean;
  covers: Pick<Covers, 'front' | 'item'>;
  /** The screens of this Mac are in front, or right behind it. */
  isAtDesk(): boolean;
  /** The screens of this Mac themselves. */
  desk(): Pick<Desk, 'isClear' | 'screen' | 'refresh' | 'wasAsked'>;
  open(): void;
  close(): void;
}) {
  let isLost = false;
  let isAsked = false;
  const isThere = () => of.isOn() && of.pages !== null;
  const turnBack = () => {
    of.close();
    void of.desk().refresh();
  };
  const place = () => {
    if (!of.isAtDesk()) return;
    const desk = of.desk();
    // With the account chosen from the start, nobody has looked here yet.
    if (isThere() && !isLost && !desk.wasAsked) return void desk.refresh();
    const may = isThere() && !isLost && desk.isClear;
    if (may && desk.screen === 'home' && !of.covers.front) of.open();
    // A message of the planner comes first. Back may lead here from any screen.
    else if (!may && of.covers.item === 'home') turnBack();
  };
  return {
    /** For the page behind it. */
    state(): Pick<PageState, 'home'> {
      if (!isThere()) return {};
      return { home: isLost ? 'earlier' : 'elsewhere' };
    },
    /** After whatever is being opened now has found its place. */
    place() {
      if (isAsked || !isThere()) return;
      isAsked = true;
      queueMicrotask(() => {
        isAsked = false;
        // The window may have closed since.
        if (!of.isGone()) place();
      });
    },
    /** True: it is lost, and the one behind it takes over. */
    lost(): boolean {
      const isHome = of.covers.item === 'home' && of.isAtDesk();
      if (!isHome || of.pages?.state !== 'failed') return false;
      isLost = true;
      turnBack();
      return true;
    },
    /**
     * Somebody turns to the account. A task that is being typed on Home of this
     * Mac is added first. If that does not work, Home stays and says why.
     */
    leave(go: () => void, stays: () => void = () => {}): void {
      const { pages } = of;
      if (!isThere() || !of.isHere() || pages?.item !== 'home') return go();
      void pages.save().then((isSaved) => {
        if (of.isOver() || !of.isHere()) return stays();
        if (isSaved) return go();
        of.open();
        stays();
      });
    },
    /** Somebody asks for this app. True if that is the Home which is there. */
    isThere(app: string): boolean {
      if (app !== 'platform' && app !== 'mac') return false;
      // Worth another try.
      if (isLost) {
        isLost = false;
        void of.desk().refresh();
      }
      return of.covers.item === 'home' && of.isAtDesk();
    },
  };
}

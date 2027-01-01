import type { BarItem } from '../app-bar.ts';
import type { AppWindow } from '../app-window.ts';
import type { Chosen, ChosenPlace } from '../chosen-place.ts';
import { hasQuestion, isLocked } from '../lock/state.ts';
import { askToLeave, CLOSE_LIMIT_MS } from '../questions.ts';
import type { windowContext } from '../window.ts';
import { isOn, isQuiet } from './gate.ts';
import type { OfflinePart } from './start.ts';

/** The pages of the website close, because Offline mode comes on. */
export class PagesClosing {
  #limit: NodeJS.Timeout | null = null;
  #now: { late(): void; settle(isDone: boolean): void } | null = null;

  get isOn(): boolean {
    return this.#now !== null;
  }

  /** `late`: some page still hasn't answered. */
  begin(late: () => void, settle: (isDone: boolean) => void): void {
    this.#now = { late, settle };
    this.again();
  }

  /** The person has answered for one page, and the others have as long again. */
  again(): void {
    if (!this.isOn) return;
    if (this.#limit) clearTimeout(this.#limit);
    this.#limit = setTimeout(() => this.#now?.late(), CLOSE_LIMIT_MS);
  }

  /** False: the person stays with a page, so the mode does not come on. */
  end(isDone: boolean): void {
    if (this.#limit) clearTimeout(this.#limit);
    this.#limit = null;
    const before = this.#now;
    this.#now = null;
    before?.settle(isDone);
  }
}

/** What the window may still do by itself in Offline mode. */
export const offlineRules = (
  place: ChosenPlace,
  offline: Pick<OfflinePart, 'ask'> | undefined
) => ({
  /** Everything opens on this Mac then, and that is nobody's choice. */
  choosePlace(to: Chosen): void {
    if (!isOn()) place.choose(to);
  },
  /** Nothing of the website may open. The person hears of it. */
  isStopped(app?: string): boolean {
    if (isQuiet()) offline?.ask(app);
    return isQuiet();
  },
});

/** What Offline mode does with the window when it comes, and when it goes. */
export function offlineInWindow(
  context: ReturnType<typeof windowContext>
): Required<
  Pick<AppWindow, 'goesOffline' | 'mayComeOnline' | 'offlineTurned'>
> {
  const { options, state, window, covers, apps, desk, pages, place } = context;
  const { isAtOwnHome, marked, openApp, showBar, stay, toDesk } = context;
  const { bar, over, placeCover, raise, isHere, placed } = context;
  /** The app of the account that was in front. It opens here, or says why not. */
  let left: BarItem | null = null;

  /**
   * A page that gives no answer may hold something, so the person decides, and
   * for that page alone. Each of the others has its own time and question.
   */
  const late = () => {
    const [first] = pages;
    if (!first) return state.offline.end(true);
    raise(first);
    // The window may be closing, too. Its limit would take the other pages
    // without a question, so it starts anew after this one.
    const isClosing = state.closing !== null;
    if (state.closing) clearTimeout(state.closing);
    if (!askToLeave(window, options.text)) {
      stay(first);
      return placeCover();
    }
    first.close();
    // That was the last page of a window that is closing.
    if (window.isDestroyed()) return;
    bar.bringForward(desk.view);
    placeCover();
    state.offline.again();
    if (isClosing)
      state.closing = setTimeout(context.closePages, CLOSE_LIMIT_MS);
  };
  /** Whoever stays with one page keeps the others, too. */
  const settled = (isDone: boolean) => {
    if (!isDone) for (const page of pages) page.keep();
    return isDone;
  };

  return {
    async goesOffline() {
      // Home of the account may still be saving how it was arranged, and so may
      // our page of a workspace.
      const isSaving =
        covers.front !== null && !placed.saves(isAtOwnHome(), covers.item);
      const mayGo = !isSaving || ((await options.pages?.save()) ?? true);
      if (window.isDestroyed()) return true;
      if (!mayGo) return 'unsaved';
      const isBusy = state.asking || state.closing || state.isChanging;
      if (isBusy || state.signedIn === null || isLocked() || hasQuestion())
        return 'busy';
      const isAtDesk = context.atDesk && !context.leaving;
      const isOnline = covers.front ? isSaving : !isAtDesk;
      // A page that only asks for the sign-in is no app to come back to.
      const item = isOnline ? (marked() ?? 'platform') : null;
      left = item === 'user' ? 'platform' : (item as BarItem | null);
      // The screens of this Mac first: without a page the window would close.
      if (isAtDesk) apps.leave();
      else toDesk();
      if (pages.size > 0) {
        const isDone = await new Promise<boolean>((resolve) => {
          state.offline.begin(late, (isDone) => resolve(settled(isDone)));
          for (const page of [...pages]) page.closeIfSaved();
        });
        if (!isDone) return false;
      }
      if (window.isDestroyed()) return true;
      apps.clear();
      // Its engine is a process of its own, which has no such mode yet.
      if (covers.item === 'chat' || covers.item === 'lumen')
        over.behind(context.leaveCover);
      return true;
    },
    async mayComeOnline() {
      // With this Mac chosen, Home stays the same one.
      if (window.isDestroyed() || !state.signedIn || place.now === 'mac')
        return true;
      return new Promise((resolve) =>
        placed.leave(
          () => resolve(true),
          () => resolve(window.isDestroyed() || !isOn())
        )
      );
    },
    async offlineTurned(app, tell) {
      if (window.isDestroyed() || state.signedIn === null) return;
      if (isOn()) {
        const target = left;
        left = null;
        // An app that doesn't open leaves the sidebar as it was.
        showBar();
        if (state.signedIn && place.now === 'account') await tell?.();
        if (!target || window.isDestroyed() || !isOn()) return;
        return over.behind(() => openApp(target));
      }
      // A start in Offline mode may not have looked.
      if (state.signedIn && place.now === null)
        await place.look(options.thisMac);
      if (window.isDestroyed()) return;
      if (app === 'online') place.choose('account');
      if (app) return openApp(app === 'online' ? 'platform' : app);
      // Home belongs to the place. Any other page stays where the person is.
      const isAtHome =
        isAtOwnHome() ||
        (context.atDesk && !covers.front && desk.item === 'platform');
      if (state.signedIn && isAtHome && place.now === 'account')
        over.behind(() => openApp('platform'));
      else showBar();
    },
  };
}

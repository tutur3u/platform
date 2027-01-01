import type { BarItem } from './app-bar.ts';
import type { AppWindowOptions } from './app-window.ts';
import { type ChosenPlace, sameOnline } from './chosen-place.ts';
import type { KeptApps } from './kept-apps.ts';
import type { placedPages } from './places/window.ts';
import type { Desk } from './this-mac/desk.ts';
import type { WindowState } from './window-lifecycle.ts';

type Parts = {
  state: WindowState;
  place: ChosenPlace;
  placed: ReturnType<typeof placedPages>;
  apps: KeptApps;
  desk: Desk;
  home: AppWindowOptions['home'];
  isStopped(item?: string): boolean;
  /** What is in front is of this Mac. */
  showsHere(): boolean;
  marked(): string | null;
  isAtOwnHome(): boolean;
  toOwnHome(): void;
  goOnline(): void;
  showBar(): void;
  openApp(app: BarItem): void;
  openWeb(address: string, app?: string): void;
};

/** Somebody chooses this Mac or the account in the list of the sidebar. */
export function choosePlaceIn(here: boolean, parts: Parts): void {
  const { state, place, placed, apps, desk, marked } = parts;
  // Said in the list itself, so it also counts in Offline mode.
  if (here) {
    placed.saveFirst(() => {
      // Whoever chooses it on Home stays on Home. From anywhere else, this
      // Mac opens as it was left.
      if (marked() === 'platform' && desk.screen !== 'home') desk.show('home');
      parts.openApp('mac');
      if (state.signedIn) place.choose('mac');
    });
    return;
  }
  if (parts.isStopped('online')) return;
  placed.leave(() => {
    const app = state.signedIn && parts.showsHere() ? marked() : null;
    const address = sameOnline(app, apps.workspace, placed.opens(app));
    place.choose('account');
    if (app === 'platform' && parts.home?.isOn()) parts.toOwnHome();
    else if (app && address) parts.openWeb(address, app);
    else if (parts.isAtOwnHome()) parts.showBar();
    else parts.goOnline();
  });
}

import type { AppId, OpenId } from '../../shared/apps/list.ts';
import { opensEntry } from '../../shared/search/groups.ts';
import type { AppWindow } from '../app-window.ts';
import { openAppIn } from '../apps/calls.ts';
import { isLocked } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { searchTable } from './table.ts';

/** The search box of the app, over the window that is there at the time. */
export const searchInApp = (host: {
  mac: Parameters<typeof searchTable>[0]['mac'];
  isOn(): boolean;
  window(): AppWindow | null;
  close(): void;
  /** The apps in the sidebar, with this Mac or the account chosen. */
  order(place: 'in' | 'out'): readonly AppId[];
  /** Offline mode may be why an app did not open. It says so then. */
  isStopped(app: OpenId): void;
}): OwnTable =>
  searchTable({
    mac: host.mac,
    isOn: host.isOn,
    has(one) {
      const here = host.window()?.apps;
      if (!here) return false;
      // Without an account the planner's calendar is always there.
      const isScreen = one === 'calendar';
      return (
        here.own().includes(one) || (isScreen && here.isSignedIn() === false)
      );
    },
    open({ app: one, id }) {
      // The box may have closed for a lock since then.
      if (isLocked()) return;
      host.window()?.apps.showHere(one, opensEntry(one) ? id : undefined);
      host.close();
    },
    close: host.close,
    pins() {
      const window = host.window();
      const order = host.order(window?.apps.isHere() ? 'out' : 'in');
      return window?.recentLumen?.() && !order.includes('lumen')
        ? [...order, 'lumen' as const]
        : order;
    },
    openApp(one) {
      const window = host.window();
      if (isLocked() || !window) return;
      try {
        openAppIn(window.apps, one);
      } catch {
        host.isStopped(one);
        // It needs a sign-in that isn't known yet. Nothing has changed.
        console.warn('[search] The app could not be opened');
      }
      host.close();
    },
  });

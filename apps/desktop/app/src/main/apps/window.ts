import {
  APP_IDS,
  type AppId,
  isAppId,
  isOnlyHere,
  keepsHere,
  type OpenId,
} from '../../shared/apps/list.ts';
import { barAppAt } from '../app-bar.ts';
import { isQuiet } from '../offline/gate.ts';
import type { Desk } from '../this-mac/desk.ts';
import type { AppsWindow } from './calls.ts';

/** What the window lends the Apps page, and nothing more than that. */
export function appsWindow(window: {
  isSignedIn(): boolean | null;
  /** This Mac is chosen in the sidebar. */
  isHere(): boolean;
  /**
   * A page that saves on this Mac opens, so the sidebar has to name it. `then`
   * runs once no page shows the place before any more, and not at all if
   * something typed there could not be saved.
   */
  chooseHere?(then: () => void): void;
  /** The page of this app shows the workspace that is chosen now. */
  isPlaced?(app: AppId): boolean;
  /** What the bar marks. */
  marked(): string | null;
  desk: Desk;
  workspace(): string | null;
  /** `mac` is the planner, with an account too. */
  openApp(app: AppId | 'mac'): void;
  /** Whether the app has a page of its own here. */
  hasPage(app: AppId): boolean;
  /** `app` is what the bar marks. An open app stays where the person is, unless exactly this address is meant. */
  openWeb(address: string, app?: string, isExact?: boolean): void;
  openPage(place: string): void;
  signIn(address?: string): void;
}): AppsWindow {
  /** The planner holds some. Signed out, it stands on this Mac anyway. */
  const inPlanner = (app: AppId): app is 'calendar' =>
    app === 'calendar' &&
    window.isSignedIn() === true &&
    window.desk.holds(app);
  const own = () =>
    APP_IDS.filter((app) => window.hasPage(app) || inPlanner(app));
  /** Its page here saves on this Mac, and has no tile of its own. */
  const canKeep = (app: AppId) => keepsHere(app) && !isOnlyHere(app);
  return {
    isSignedIn: window.isSignedIn,
    isHere: window.isHere,
    appInFront() {
      const item = window.marked();
      return isAppId(item) ? item : null;
    },
    hasOwn: () => window.desk.hasOwn,
    own,
    kept: () =>
      window.isSignedIn() === true && !window.isHere()
        ? own().filter((app) => canKeep(app) && window.desk.holds(app))
        : [],
    isOffline: isQuiet,
    workspace: window.workspace,
    // With an account too: the bar then opens the website, and this the page.
    showApps: () => window.openPage('/apps'),
    showHere(app, entry) {
      if (window.hasPage(app)) {
        const go = () =>
          window.openPage(entry ? `/${app}/${entry}` : `/${app}`);
        // An entry of this Mac is nowhere in a workspace.
        const isMissed = entry !== undefined && window.isPlaced?.(app) === true;
        const isOther = canKeep(app) || isMissed;
        if (window.isSignedIn() === true && isOther && window.chooseHere)
          return window.chooseHere(go);
        return go();
      }
      window.openApp(inPlanner(app) ? 'mac' : app);
      if (app !== 'calendar') return;
      // Signed out, it stands on this Mac anyway, and only the entry is new.
      const isHit = entry !== undefined && window.isSignedIn() === false;
      if (inPlanner(app) || isHit) window.desk.show(app, entry);
    },
    openWeb(address) {
      const app = barAppAt(address);
      // A page of the workspace itself is no app that could be open already.
      window.openWeb(address, app === 'platform' || !app ? undefined : app);
    },
    openShop: (address) => window.openWeb(address, 'storefront', true),
    askToSignIn: (app: OpenId) => window.openPage(`/apps/${app}/sign-in`),
    signIn: (address) => window.signIn(address ?? undefined),
  };
}

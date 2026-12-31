import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type test from 'node:test';
import { onPlaceNews } from '../src/main/app-place.ts';
import type { AppWindow, AppWindowOptions } from '../src/main/app-window.ts';
import { AppUse } from '../src/main/app-use.ts';
import type { PinFile } from '../src/main/apps/pin-file.ts';
import type { BarFold } from '../src/main/bar-fold.ts';
import type { ChosenPlace } from '../src/main/chosen-place.ts';
import { SESSION_PARTITION } from '../src/main/config.ts';
import type { HomeInWindow } from '../src/main/home/start.ts';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { Lumen } from '../src/main/covers.ts';
import type { OfflinePart } from '../src/main/offline/start.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import type {
  OverPages,
  SettingsPages,
} from '../src/main/pages/settings-pages.ts';
import { PendingLogin } from '../src/main/oauth.ts';
import type { PlacesInWindow } from '../src/main/places/window.ts';
import type { SideLists } from '../src/main/side/lists.ts';
import { stringsFor } from '../src/main/strings.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import type { Refusal } from '../src/main/this-mac/gate.ts';
import { Notes } from '../src/main/this-mac/notes.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import {
  type BaseWindow as FakeWindow,
  type FakeContents,
  seen,
  signIn,
  WebContentsView,
} from './fake-electron.ts';
import { aMac, NAMES, type Opened } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createAppWindow } = await import('../src/main/window.ts');
export const { hardenSession } = await import('../src/main/session.ts');

export const at = (path: string) => `https://tuturuuu.com${path}`;
export const launch = (path: string) => at(`${path}?source=sidebar-apps`);

/** Why the planner stays closed, for the next windows. */
export const refusal = {
  why: null as Refusal | null,
  /** The look at the app's own signature, which takes a moment. */
  looked: Promise.resolve(),
};

/** What the sidebar of the next windows remembers, and what it can name. */
export const sidebar = {
  fold: null as BarFold | null,
  libraries: null as Libraries | null,
  /** The app's own Home, as its switch in Labs stands. */
  home: undefined as HomeInWindow | undefined,
  /** The lists beside the pages. Without it, those of the own pages. */
  side: undefined as SideLists | undefined,
  /** Our pages for a workspace. */
  places: undefined as PlacesInWindow | undefined,
  /** The switch of Offline mode. */
  offline: undefined as OfflinePart | undefined,
  /** Hears of the window before anything happens in it. */
  opened: undefined as ((app: AppWindow) => void) | undefined,
  /** The place chosen before. Without it, nobody has and nothing is saved. */
  chosen: undefined as ChosenPlace | undefined,
  /** Whether they may close, as the app says it. */
  mayClose: undefined as AppWindowOptions['mayClose'],
};

/** The window of the app, with someone signed in or, with null, nobody. */
export async function openWindow(
  t: test.TestContext,
  start: string | null = at('/personal'),
  use = new AppUse('/dev/null/app-use.json'),
  person: string | null = 'anna',
  mac?: Opened,
  lumen: Lumen | null = null,
  // This file exists everywhere, so the first page does not come.
  firstStart = new FirstStart('/dev/null', true),
  pages: OwnPages | null = null,
  pins?: PinFile,
  settings: SettingsPages | null = null,
  search: { pages: OverPages; isOn(): boolean } | null = null
) {
  seen.contents.length = 0;
  seen.questions = 0;
  seen.answer = 1;
  seen.boxes.length = 0;
  seen.button = 0;
  seen.file = null;
  const text = stringsFor('en');
  mac ??= await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: () => refusal.looked.then(() => refusal.why),
    copyFailed() {},
  });
  await signIn(person);
  /** What the menu heard about the first page. */
  const choices: boolean[] = [];
  /** How often it heard that this Mac was chosen, or no longer is. */
  const places: boolean[] = [];
  const app = createAppWindow({
    locale: 'en',
    text,
    pendingLogin: new PendingLogin(),
    use,
    thisMac,
    notes: new Notes(thisMac, Date.now),
    firstStart,
    lumen,
    pages,
    side: sidebar.side ?? pages?.side,
    settings,
    search,
    ...(sidebar.fold && { fold: sidebar.fold }),
    libraries: sidebar.libraries,
    pins,
    home: sidebar.home,
    places: sidebar.places,
    chosen: sidebar.chosen,
    offline: sidebar.offline,
    ...(sidebar.mayClose && { mayClose: sidebar.mayClose }),
    choosing: (is) => choices.push(is),
    ...(start && { initialUrl: start }),
  });
  sidebar.opened?.(app);
  onPlaceNews(() => places.push(app.apps.isHere()));
  t.after(() => {
    app.window.destroy();
    for (const contents of seen.contents) contents.close();
    thisMac.close();
  });
  await tick();
  const isBar = ({ preferences }: FakeContents) =>
    preferences.partition === 'app-bar';
  const isWeb = ({ preferences }: FakeContents) =>
    preferences.partition === SESSION_PARTITION;
  const bar = seen.contents.find(isBar);
  assert.ok(bar);
  /** Clicks an app in the bar, which then holds the keyboard. */
  const press = (name: string) => bar.ipc.emit('bar:open', {}, name);
  /** Opens the menu of the libraries in the sidebar and chooses there. */
  const choose = (library: 'Online' | 'Only on this Mac') => {
    bar.ipc.emit('bar:press', {}, 'library');
    assert.ok(seen.menu);
    seen.menu.choose(library);
  };
  /** The web pages in the order they opened. */
  const page = (index: number) => {
    const found = seen.contents.filter(isWeb);
    assert.ok(found[index], `page ${index}`);
    return found[index];
  };
  // With a place of its own, the test says what has to be in front.
  if (person && !sidebar.chosen) await page(0).draw();
  const web = () => seen.contents.filter(isWeb);
  const own = () =>
    seen.contents.filter((contents) => !isBar(contents) && !isWeb(contents));
  /** Everything but Settings, which lies over it. */
  const stage = () => {
    const behind = (app.window as unknown as FakeWindow).stage.children.find(
      (child) => !(child instanceof WebContentsView)
    );
    assert.ok(behind);
    return behind;
  };
  /** The web page nearest to the person, or the screens of this Mac. */
  const front = () => {
    const [top] = stage().children.slice(-1);
    if (top instanceof WebContentsView) return top.webContents;
    return top?.children.length ? 'this mac' : undefined;
  };
  /** What the bar shows now. */
  const marked = () =>
    bar.last.get('bar:state')?.[0] as {
      active: string | null;
      signedIn: boolean;
      waiting: boolean;
      here: boolean;
      library: string;
      picture: string;
      saves: 'mac' | null;
      leaving: boolean;
      offline: boolean;
      folded: boolean;
      profile: { name: string; initials: string; badge: string } | null;
    };
  /** The bar as the person sees it: its place, or null without it. */
  const barAt = () => {
    const isBarView = (view: unknown) =>
      view instanceof WebContentsView && view.webContents === bar;
    const view = stage().children.find(isBarView);
    const found = view as unknown as WebContentsView | undefined;
    return found?.shown ? found.bounds.x : null;
  };
  return {
    ...{ app, bar, barAt, choices, choose, front, mac, marked, own, places },
    ...{ page, press, stage, text, thisMac, web },
  };
}

/**
 * Lets a load that has started arrive, and then every answer that a page has
 * under way. On a busy computer the pause can end before the first of them.
 */
export async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 5));
  for (let turn = 0; turn < 3; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

export const real = (contents: FakeContents) =>
  contents as unknown as Electron.WebContents;

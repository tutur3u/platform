import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type test from 'node:test';
import { AppUse } from '../src/main/app-use.ts';
import { SESSION_PARTITION } from '../src/main/config.ts';
import type { Lumen } from '../src/main/lumen/lumen.ts';
import { PendingLogin } from '../src/main/oauth.ts';
import { stringsFor } from '../src/main/strings.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import type { Refusal } from '../src/main/this-mac/gate.ts';
import { Notes } from '../src/main/this-mac/notes.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import {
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

/** The window of the app, with someone signed in or, with null, nobody. */
export async function openWindow(
  t: test.TestContext,
  start: string | null = at('/personal'),
  use = new AppUse('/dev/null/app-use.json'),
  person: string | null = 'anna',
  mac?: Opened,
  lumen: Lumen | null = null,
  // This file exists everywhere, so the first page does not come.
  firstStart = new FirstStart('/dev/null', true)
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
  const app = createAppWindow({
    locale: 'en',
    text,
    pendingLogin: new PendingLogin(),
    use,
    thisMac,
    notes: new Notes(thisMac, Date.now),
    firstStart,
    lumen,
    choosing: (is) => choices.push(is),
    stayed() {},
    restart: () => (seen.restarts += 1),
    ...(start && { initialUrl: start }),
  });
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
  /** The web pages in the order they opened. */
  const page = (index: number) => {
    const found = seen.contents.filter(isWeb);
    assert.ok(found[index], `page ${index}`);
    return found[index];
  };
  if (person) await page(0).draw();
  const web = () => seen.contents.filter(isWeb);
  const own = () =>
    seen.contents.filter((contents) => !isBar(contents) && !isWeb(contents));
  /** The web page nearest to the person, or the screens of this Mac. */
  const front = () => {
    const [top] = app.window.contentView.children.slice(-1);
    if (top instanceof WebContentsView) return top.webContents;
    return top?.children.length ? 'this mac' : undefined;
  };
  /** What the bar shows now. */
  const marked = () =>
    bar.last.get('bar:state')?.[0] as {
      active: string | null;
      signedIn: boolean;
      waiting: boolean;
    };
  /** The bar as the person sees it: its place, or null without it. */
  const barAt = () => {
    const isBarView = (view: unknown) =>
      view instanceof WebContentsView && view.webContents === bar;
    const view = app.window.contentView.children.find(isBarView);
    const found = view as unknown as WebContentsView | undefined;
    return found?.shown ? found.bounds.x : null;
  };
  return {
    ...{ app, bar, barAt, choices, front, mac, marked, own },
    ...{ page, press, text, thisMac, web },
  };
}

/** Lets a load that has started arrive. */
export const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

export const real = (contents: FakeContents) =>
  contents as unknown as Electron.WebContents;

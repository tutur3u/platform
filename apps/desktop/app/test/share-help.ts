import type test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { stringsFor } from '../src/main/strings.ts';
import { BrowserWindow, FakeContents, seen } from './fake-electron.ts';
import { at, openWindow, real } from './window-help.ts';

const { ScreenShare } = await import('../src/main/screen-share/share.ts');
const { answerShareWindow } =
  await import('../src/main/screen-share/window.ts');

export const { macOS } = await import('../src/main/screen-share/elsewhere.ts');
// No test looks at the windows of the Mac it runs on.
macOS.windows = async () =>
  JSON.stringify([
    { id: 8, name: 'Far', path: '', picture: '' },
    { id: 7, name: 'Also near', path: '', picture: '' },
    { id: 'x', name: 1 },
  ]);

export const ROOM = at('/meet/r/abc');
/**
 * A timer that nobody ends keeps this process alive, and then the whole run
 * waits for it. This one holds up nothing by itself.
 */
setTimeout(() => {
  console.error('Still open:', process.getActiveResourcesInfo());
  process.exit(1);
}, 60_000).unref();

type Streams = Electron.Streams | null;
/** Lets the app go on, also while the clock of the test stands still. */
export const tick = async () => {
  for (let turn = 0; turn < 10; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

/** A Meet page in front, and Electron as far as it takes part in a capture. */
export async function meet(t: test.TestContext, url = ROOM) {
  await openWindow(t);
  seen.screenAccess = 'granted';
  const page = new FakeContents({});
  page.arrive(url);
  let isInFront = true;
  const crashed = { count: 0 };
  Object.assign(page, {
    forcefullyCrashRenderer() {
      crashed.count += 1;
      page.emit('render-process-gone');
    },
  });
  const share = new ScreenShare(
    stringsFor('en'),
    {
      isWanted: () => isInFront,
      inFront: async () => isInFront,
    },
    true
  );
  const contents = real(page);
  /** Of the request that the page made last. */
  let id = 0;
  const fail = () => share.failed(contents, id, 'AbortError', 'x');
  t.after(() => {
    share.stop();
    page.emit('render-process-gone');
    setLocked(false);
  });
  const answers: Streams[] = [];
  /** The windows of sharing: the panel, and later the small one. */
  const window = () =>
    seen.windows.findLast(
      (one): one is BrowserWindow =>
        one instanceof BrowserWindow &&
        !one.destroyed &&
        one.webContents.preferences?.partition !== 'share-toolbar'
    );
  const toolbar = () =>
    seen.windows.findLast(
      (one): one is BrowserWindow =>
        one instanceof BrowserWindow &&
        !one.destroyed &&
        one.webContents.preferences?.partition === 'share-toolbar'
    );
  /** What the person does in the panel. Undefined: nothing yet. */
  let press: unknown = { id: 'window:7:0' };
  const inPanel = async () => {
    const panel = window();
    if (!panel || press === undefined) return;
    const { ipc, mainFrame } = panel.webContents;
    panel.webContents.emit('dom-ready');
    await tick();
    ipc.emit('share-panel:done', { senderFrame: mainFrame }, press);
  };
  /** The page has its stream and opens the small window. */
  const start = () => {
    const words = share.started(contents);
    const answer = answerShareWindow(contents, 'about:blank', 'tuturuuu-share');
    if (words && answer?.action === 'allow') {
      const small = new BrowserWindow({ webPreferences: {} });
      small.focused = false;
      page.emit('did-create-window', small);
    }
    return words;
  };
  /** The new way: Electron runs the handler inside the callback. */
  const newWay = async ({
    frame = page.mainFrame as object,
    userGesture = true,
    isMainFrame = true,
    announced = true,
  } = {}) => {
    if (announced) id = share.ask(contents) || id;
    let allowed = false;
    let choice: Promise<void> | undefined;
    share.permit(contents, { requestingUrl: page.url, isMainFrame }, (yes) => {
      allowed = yes;
      if (yes)
        choice = share.choose(
          { frame, userGesture, audioRequested: true } as never,
          (streams) => answers.push(streams)
        );
    });
    await inPanel();
    await choice;
    return allowed;
  };
  /** The old way: Electron starts the capture and asks nobody. */
  const oldWay = () => {
    let allowed = false;
    share.permit(
      contents,
      { requestingUrl: page.url, isMainFrame: true },
      (yes) => {
        allowed = yes;
      }
    );
    return allowed;
  };
  return {
    ...{ answers, contents, crashed, newWay, oldWay, page, share },
    ...{ fail, inPanel, start, toolbar, window },
    choose(value: unknown) {
      press = value;
    },
    leaveFront() {
      isInFront = false;
    },
  };
}

/**
 * A share that is on, with the toolbar as the person's hand. A test that stops
 * the clock does so in `before`: no later clock can end a timer of this one.
 */
export async function sharing(
  t: test.TestContext,
  choice: object = {},
  before = () => {}
) {
  const all = await meet(t);
  const { contents, newWay, page, share, start, toolbar } = all;
  all.choose({ id: 'window:7:0', ...choice });
  before();
  await newWay();
  const words = start();
  const press = (act: string) =>
    toolbar()?.webContents.ipc.emit('share-toolbar:press', {}, act);
  /** The page takes the sound that it was told to, as Electron runs it. */
  const takeSound = () => {
    let allowed = false;
    const streams: Streams[] = [];
    share.permit(
      contents,
      { requestingUrl: page.url, isMainFrame: true },
      (yes) => {
        allowed = yes;
        if (yes)
          void share.choose(
            { frame: page.mainFrame, audioRequested: true } as never,
            (given) => streams.push(given)
          );
      }
    );
    return allowed ? streams[0] : undefined;
  };
  const switches = () => page.last.get('share:switch')?.[0];
  return { ...all, press, switches, takeSound, words };
}

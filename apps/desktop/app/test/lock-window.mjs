// Usage: electron test/lock-window.mjs, after `bun run build`, on a Mac with a
// screen. It starts the whole app, locked, in a folder that is thrown away.
// Only the answer of macOS to Touch ID is replaced; a test can't press it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  app,
  BaseWindow,
  dialog,
  Menu,
  powerMonitor,
  systemPreferences,
  webContents,
  WebContentsView,
} from 'electron';

const root = mkdtempSync(join(tmpdir(), 'lock-window-'));
const folder = join(root, 'app');
mkdirSync(folder);
writeFileSync(
  join(folder, 'app-lock.json'),
  '{"on":true,"after":60,"offered":true}'
);
app.setPath('userData', folder);
app.commandLine.appendSwitch('user-data-dir', folder);
// Nothing here needs the keychain of the person. This makes sure of it.
app.commandLine.appendSwitch('use-mock-keychain');

const proofs = [];
const askNobody = () =>
  new Promise((resolve, reject) => {
    proofs.push({ yes: resolve, no: () => reject(new Error('Canceled')) });
  });
systemPreferences.promptTouchID = askNobody;
// Or a real box of macOS would come.
assert.equal(systemPreferences.promptTouchID, askNobody);
// On a Mac that nobody touches for an hour the app would lock itself again.
powerMonitor.getSystemIdleTime = () => 0;
assert.equal(powerMonitor.getSystemIdleTime(), 0);

/** Another app may be in front, and the system opens this one behind it. */
async function comeToFront() {
  app.focus({ steal: true });
  await sleep(500);
  // A window that came to the front has asked by itself.
  for (const proof of proofs.splice(0)) proof.no();
  await sleep(300);
}

const say = (text) => process.stdout.write(`${text}\n`);
async function until(probe, what, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return say(`PASS ${what}`);
    await sleep(50);
  }
  assert.fail(`never: ${what}`);
}
/** Pictures of the lock for a person to look at, where a folder is named. */
async function picture(name) {
  const to = process.env.LOCK_PICTURES;
  if (!to) return;
  const image = await lockPage().capturePage();
  writeFileSync(join(to, `${name}.png`), image.toPNG());
}
const PLANNER = 'tuturuuu-app://this-mac/';
const LATE = 'data:text/html,<title>late</title><input>';
const isLockPage = (page) => /locked|khóa/.test(page.getTitle());
const all = () => webContents.getAllWebContents();
const lockPage = () => all().find(isLockPage);
const pages = () => all().filter((page) => !isLockPage(page));
const seenBy = (page) =>
  page.executeJavaScript('document.visibilityState').catch(() => 'gone');
const seen = async () => {
  const states = await Promise.all(pages().map(seenBy));
  return states.filter((state) => state === 'visible').length;
};
const item = (label, menu = Menu.getApplicationMenu()) => {
  for (const one of menu.items) {
    if (one.label === label) return one;
    const inside = one.submenu && item(label, one.submenu);
    if (inside) return inside;
  }
  return null;
};
/** How often a hidden page got the keyboard, since it was asked last. */
function countTaken() {
  let count = 0;
  const watch = (page) =>
    page.on('focus', () => {
      if (!isLockPage(page)) count += 1;
    });
  for (const page of pages()) watch(page);
  app.on('web-contents-created', (_event, page) => watch(page));
  return () => {
    const was = count;
    count = 0;
    return was;
  };
}
/** Only one page of all can have it, and none while another app is in front. */
function whoHasKeyboard(when, taken) {
  const focused = webContents.getFocusedWebContents();
  say(`NOTE hidden pages got the keyboard for a moment${when}: ${taken}`);
  say(
    !focused
      ? `OPEN which page has the keyboard${when}: this window was not in front`
      : isLockPage(focused)
        ? `PASS the lock page has the keyboard${when}`
        : `WRONG a hidden page has the keyboard${when}`
  );
  assert.ok(!focused || isLockPage(focused));
}
/** Presses one key in each of these pages. How many of them noticed it. */
async function keysIn(list) {
  const ask = (page, code) =>
    Promise.race([
      page.executeJavaScript(code).catch(() => null),
      sleep(2_000).then(() => null),
    ]);
  const heard = await Promise.all(
    list.map(async (page) => {
      const isReady = await ask(
        page,
        `window.heard = 0; window.addEventListener('keydown', () => { window.heard += 1; }, { capture: true, once: true }); 1`
      );
      if (page.isDestroyed()) return null;
      page.sendInputEvent({ type: 'keyDown', keyCode: 'A' });
      page.sendInputEvent({ type: 'keyUp', keyCode: 'A' });
      await sleep(300);
      return isReady ? ask(page, 'window.heard') : null;
    })
  );
  const answered = heard.filter((count) => count !== null);
  return {
    asked: answered.length,
    heard: answered.filter((count) => count > 0).length,
  };
}
async function noKeyBehind(when) {
  const { asked, heard } = await keysIn(pages());
  assert.ok(asked > 1, 'several hidden pages could answer');
  assert.equal(heard, 0, `hidden pages that got a key${when}`);
  say(`PASS no key reaches the ${asked} hidden pages${when}`);
}
/** A real click of the mouse on the button, as Chromium hears it. */
async function press(page) {
  const { x, y } = await page.executeJavaScript(
    `(() => { const { x, y, width, height } = document.querySelector('button').getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`
  );
  const at = { x: Math.round(x), y: Math.round(y), button: 'left' };
  page.sendInputEvent({ type: 'mouseDown', clickCount: 1, ...at });
  page.sendInputEvent({ type: 'mouseUp', clickCount: 1, ...at });
}

/** A page that finishes loading while the app is locked, and comes forward. */
async function latePage(window) {
  const stage = window.contentView.children.find((view) => !view.webContents);
  assert.ok(stage);
  const page = new WebContentsView();
  await page.webContents.loadURL(LATE);
  page.setBounds({ x: 0, y: 0, width: 800, height: 600 });
  stage.addChildView(page);
  page.setVisible(true);
  // Long enough to be drawn, if it could be.
  await sleep(1_000);
  assert.equal(await seenBy(page.webContents), 'hidden');
  assert.equal(await seen(), 0);
  assert.equal(stage.getVisible(), false);
  assert.equal(window.contentView.children.at(-1).webContents, lockPage());
  say('PASS a page that comes late stays unseen behind the lock page');
  return { page, stage };
}

/** The boxes of the app. They are real; this only writes down how they end. */
function watchBoxes() {
  const boxes = [];
  const show = dialog.showMessageBox;
  const watched = (window, box) => {
    const one = { message: box.message, isGone: false };
    boxes.push(one);
    const answer = show.call(dialog, window, box);
    const gone = () => {
      one.isGone = true;
    };
    answer.then(gone, gone);
    return answer;
  };
  dialog.showMessageBox = watched;
  assert.equal(dialog.showMessageBox, watched);
  return boxes;
}

/** The lock and boxes that are open, and another app in front. */
async function boxesAndLeaving(window) {
  const boxes = watchBoxes();
  const unlock = async () => {
    if (proofs.length === 0) item('Unlock…').click();
    await until(() => proofs.length > 0, 'the menu asks macOS');
    proofs.splice(0).at(-1).yes();
    await until(() => !lockPage(), 'the app is open');
  };
  await unlock();
  const planner = pages().find((page) => page.getURL() === PLANNER);
  assert.ok(planner);
  await planner.executeJavaScript(
    `{ const note = document.createElement('textarea'); note.id = 'unsaved'; note.value = 'Rice'; document.body.append(note); } 0`
  );
  const isKept = async () => {
    assert.equal(window.isDestroyed(), false);
    const text = await planner.executeJavaScript(
      `document.querySelector('#unsaved')?.value`
    );
    assert.equal(text, 'Rice');
  };
  // The planner says that it could not save. The disk is fine here.
  const send = planner.send.bind(planner);
  planner.send = (channel, ...values) => {
    if (channel !== 'this-mac:save') return send(channel, ...values);
    const from = { sender: planner, senderFrame: planner.mainFrame };
    setImmediate(() => planner.ipc.emit('this-mac:saved', from, false));
  };

  window.close();
  await until(() => boxes.length === 1, 'closing asks about unsaved text');
  assert.equal(boxes[0].message, 'Leave without saving?');
  await sleep(1_000);
  assert.equal(boxes[0].isGone, false);
  item('Lock Now').click();
  await until(() => boxes[0].isGone, 'its box goes at the lock');
  await until(async () => (await seen()) === 0, 'and no page can be seen');
  assert.ok(lockPage());
  await isKept();
  say('PASS the text is still there');

  window.close();
  await until(() => boxes.length === 2, 'closing the locked app says why not');
  assert.equal(boxes[1].message, 'Unlock Tuturuuu first');
  await sleep(1_000);
  assert.equal(boxes[1].isGone, false);
  assert.ok(lockPage());
  await unlock();
  await until(() => boxes[1].isGone, 'that box goes once the app is open');
  await isKept();
  say('PASS the text is still there after unlocking');

  // Nobody can press a box that blocks the app, so its answer is replaced.
  // Both clocks go on by an hour, as if it had been open for so long.
  let later = 0;
  const day = Date.now.bind(Date);
  const time = performance.now.bind(performance);
  Date.now = () => day() + later;
  performance.now = () => time() + later;
  const { askToLeave } = await import('../dist/main/questions.js');
  const { stringsFor } = await import('../dist/main/strings.js');
  const ask = (ms) => {
    dialog.showMessageBoxSync = () => {
      later += ms;
      return 1;
    };
    return askToLeave(window, stringsFor('en'));
  };
  assert.equal(ask(0), true);
  assert.equal(lockPage(), undefined);
  assert.equal(ask(60 * 60_000), false);
  await until(() => lockPage(), 'a box that was open for too long locks it');
  await isKept();
  say('PASS its "Leave" does not count, and the text is still there');
  await unlock();

  // The news gets lost, and only the lock itself can see it.
  app.removeAllListeners('did-resign-active');
  await comeToFront();
  if (!app.isActive()) say('NOTE this app could not come to the front');
  app.hide();
  await until(() => !app.isActive(), 'another app is in front');
  // It looks every ten seconds. The first look sees it, a later one locks.
  await sleep(11_000);
  assert.equal(lockPage(), undefined);
  later += 60 * 60_000;
  await until(() => lockPage(), 'the lock comes after the time away', 12_000);
  assert.equal(await seen(), 0);
}

async function run() {
  await until(() => lockPage(), 'the app starts with the lock page');
  await sleep(500);
  assert.equal(BaseWindow.getAllWindows().length, 1);
  assert.equal(pages().length, 0);
  say('PASS there is no other page behind it');
  await picture('locked');
  await comeToFront();

  await lockPage().executeJavaScript(
    `document.querySelector('button').click(); 0`
  );
  await sleep(300);
  assert.equal(proofs.length, 0);
  say('PASS a click by a script asks nothing');
  await press(lockPage());
  await until(() => proofs.length === 1, 'a click by a person asks macOS');
  proofs.splice(0)[0].no();
  await until(
    async () =>
      /still locked|vẫn đang khóa/.test(
        await lockPage()
          .executeJavaScript('document.body.innerText')
          .catch(() => '')
      ),
    'a no leaves it locked and says so'
  );
  await picture('still-locked');
  assert.equal(pages().length, 0);
  await press(lockPage());
  await until(() => proofs.length === 1, 'it can be asked again');
  proofs.splice(0)[0].yes();
  await until(() => !lockPage() && pages().length > 0, 'a yes opens the app');
  await until(async () => (await seen()) > 0, 'its pages can be seen');
  assert.equal(BaseWindow.getAllWindows().length, 1);

  const [window] = BaseWindow.getAllWindows();
  item('Lock Now')?.click();
  await until(() => lockPage(), '"Lock Now" covers the window');
  await until(async () => (await seen()) === 0, 'no page can be seen');
  assert.equal(item('Lock Now'), null);
  assert.equal(item('Reload'), null);
  say('PASS the menu leads nowhere');
  await comeToFront();
  const taken = countTaken();
  const late = await latePage(window);
  whoHasKeyboard('', taken());
  await noKeyBehind('');
  // The planner loads its page again by itself.
  const own = pages().find((page) => page.getURL() === PLANNER);
  assert.ok(own);
  const isBack = new Promise((done) => own.once('did-finish-load', done));
  own.forcefullyCrashRenderer();
  await isBack;
  await sleep(300);
  whoHasKeyboard(' after the planner crashed behind it', taken());
  await noKeyBehind(' after the planner crashed behind it');
  const hidden = late.page.webContents;
  await hidden.loadURL(LATE);
  await sleep(300);
  whoHasKeyboard(' after a hidden page loaded again', taken());
  await noKeyBehind(' after a hidden page loaded again');
  await hidden.executeJavaScript(
    `window.focus(); document.querySelector('input').focus(); 0`,
    true
  );
  await sleep(300);
  whoHasKeyboard(' after a hidden page asked for it', taken());
  await noKeyBehind(' after a hidden page asked for it');
  for (const page of pages()) page.focus();
  window.focus();
  await sleep(300);
  whoHasKeyboard(' after the hidden pages were given it', taken());
  await noKeyBehind(' after the hidden pages were given it');
  lockPage().forcefullyCrashRenderer();
  await noKeyBehind(' while the lock page is gone');
  await sleep(500);
  assert.equal(await seen(), 0);
  await until(() => lockPage(), 'the lock page comes back after a crash');
  await sleep(300);
  whoHasKeyboard(' after it came back', taken());

  await comeToFront();
  await press(lockPage());
  await until(() => proofs.length === 1, 'macOS is asked');
  powerMonitor.emit('suspend');
  proofs.splice(0)[0].yes();
  await sleep(500);
  assert.ok(lockPage());
  assert.equal(await seen(), 0);
  say('PASS a yes from before the Mac slept opens nothing');
  await press(lockPage());
  await until(() => proofs.length > 0, 'macOS is asked for this lock');
  proofs.splice(0).at(-1).yes();
  await until(() => !lockPage(), 'and opens it');
  await until(
    async () => (await seenBy(late.page.webContents)) === 'visible',
    'the page that was late can be seen now'
  );
  hidden.focus();
  assert.deepEqual(await keysIn([hidden]), { asked: 1, heard: 1 });
  say('PASS the same key reaches the open page');
  late.stage.removeChildView(late.page);
  late.page.webContents.close();
  await until(async () => (await seen()) > 0, 'its pages can be seen again');

  window.minimize();
  await until(() => window.isMinimized(), 'the window is in the Dock', 5_000);
  powerMonitor.emit('lock-screen');
  await sleep(1_000);
  assert.equal(window.isVisible(), false);
  say(`NOTE after the lock it is hidden; minimised: ${window.isMinimized()}`);
  app.emit('activate');
  await until(() => window.isVisible(), 'a click in the Dock brings it back');
  assert.ok(lockPage());
  assert.equal(await seen(), 0);
  await boxesAndLeaving(window);
}

app.whenReady().then(async () => {
  let failed = 0;
  try {
    await run();
    say('ALL PASSED');
  } catch (error) {
    failed = 1;
    say(`FAIL ${error?.stack ?? error}`);
  }
  for (const window of BaseWindow.getAllWindows()) window.destroy();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  app.exit(failed);
});
void import('../dist/main/main.js');

// Usage: electron test/unsent-window.mjs, after `bun run build`, on a computer
// with a screen. It starts the whole app in a folder that is thrown away, with
// made-up text in Chat that isn't sent, and quits it as a person does and as an
// installer does. Only the button in the question is pressed by the test.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, dialog } from 'electron';

const root = mkdtempSync(join(tmpdir(), 'unsent-window-'));
const folder = join(root, 'app');
mkdirSync(folder);
app.setPath('userData', folder);
app.commandLine.appendSwitch('user-data-dir', folder);
// Nothing here needs the keychain of the person. This makes sure of it.
app.commandLine.appendSwitch('use-mock-keychain');
// The app on this computer may be running, and its data is a person's. This has
// its own folder before the app's code is there, or it doesn't start at all.
const theirs = realpathSync(app.getPath('appData'));
const own = realpathSync(folder);
const isOwn = () =>
  realpathSync(app.getPath('userData')) === own &&
  app.commandLine.getSwitchValue('user-data-dir') === folder &&
  own !== theirs &&
  !own.startsWith(join(theirs, '/')) &&
  !app.isPackaged;
assert.ok(isOwn(), 'Not a folder of its own');

const say = (text) => process.stdout.write(`${text}\n`);
const PROJECT = '11111111-1111-4111-8111-111111111111';
const TEXT = 'Made up, and not sent';
const questions = [];
let button = 0;
const answer = async (...given) => {
  questions.push(given.at(-1).message);
  return { response: button, checkboxChecked: false };
};
dialog.showMessageBox = answer;
// Or a real box would come, and nobody is here to press it.
assert.equal(dialog.showMessageBox, answer);

async function until(probe, what, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return say(`PASS ${what}`);
    await sleep(50);
  }
  assert.fail(`never: ${what}`);
}
const finish = (error) => {
  rmSync(root, { recursive: true, force: true });
  say(error ? `RESULT RED ${error.message}` : 'RESULT GREEN');
  app.exit(error ? 1 : 0);
};
const stop = setTimeout(() => finish(new Error('too slow')), 90_000);
/** Only the last quit may get this far. */
let mayEnd = false;
app.on('will-quit', (event) => {
  event.preventDefault();
  clearTimeout(stop);
  finish(mayEnd ? null : new Error('it quit with the text in it'));
});

async function all() {
  await import('../dist/main/main.js');
  assert.ok(isOwn(), 'Another folder than its own');
  const { hasUnsent, unsentTexts, whoseUnsent } =
    await import('../dist/main/chat/account.js');
  await app.whenReady();
  await until(() => BaseWindow.getAllWindows().length === 1, 'the window');
  // The one place that the app itself uses.
  const kept = unsentTexts({ changed() {} });
  const type = async (text) => {
    const { whose } = await kept.read(PROJECT, null);
    await kept.keep(whose, PROJECT, null, text);
  };
  await until(async () => {
    await type(TEXT).catch(() => {});
    return hasUnsent() && whoseUnsent() === 'nobody';
  }, 'text that nobody has sent');
  const isThere = async () =>
    BaseWindow.getAllWindows().length === 1 &&
    (await kept.read(PROJECT, null)).text === TEXT;
  questions.length = 0;

  app.quit();
  await until(() => questions.length === 1, 'a normal quit asks');
  await sleep(1_000);
  assert.ok(await isThere(), 'the text is gone after Go Back');
  assert.match(questions[0], /unsent text|chưa gửi/);
  say('PASS after Go Back the app and the text are still there');

  // What an installer sends, here only to this process. A Canary waits, and others ask the person.
  process.kill(process.pid, 'SIGTERM');
  await sleep(2_000);
  assert.ok(await isThere(), 'the text is gone after an installer');
  say(
    `PASS an installer doesn't take the text (asked ${questions.length - 1})`
  );

  button = 1;
  mayEnd = true;
  const before = questions.length;
  app.quit();
  await sleep(10_000);
  assert.fail(
    `still open after Quit Anyway (asked ${questions.length - before})`
  );
}
void all().catch(finish);

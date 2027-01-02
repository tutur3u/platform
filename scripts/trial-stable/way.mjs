// Usage: way.mjs APP DUMP. From the public 1.1.1 to the app that `app.mjs` made,
// and back by the steps of the download page, with made-up entries. Keeps what
// each page shows. The engine of this app has no certificate, so macOS does not
// give it the key that 1.1.1 saved; the signed release is asked for that.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  note,
  PATHS,
  picture,
  run,
} from '../desktop-canary/signed-use/mac.mjs';
import { addRecord, hasRecord } from '../desktop-nightly/lumen-use.mjs';
import {
  addKey,
  addSlides,
  addSubtask,
  appNow,
  askFirst,
  assertAsksFirst,
  assertKept,
  assertRemovedKey,
  assertSavedKey,
  assertNoSubtask,
  assertSettingsFirst,
  assertShown,
  assertStopped,
  EARLIER,
  engineOf,
  fill,
  need,
  NEWER,
  openNew,
  removeKey,
  TARGET,
} from '../desktop-stable/made-up.mjs';
import { keysIn } from '../desktop-stable/proof.mjs';
import { openEntry, prepare } from './older.mjs';

const [app, dump] = process.argv.slice(2);
mkdirSync(PATHS.shown, { recursive: true });
const PLANNER = join(TARGET.data, 'This Mac');
const zip = join(process.env.RUNNER_TEMP, 'older.zip');
const madeUp = () => `sk-made-up-${randomBytes(8).toString('hex')}`;
const secret = madeUp();
let started;
let entries;
let later;
let failures = 0;
let number = 0;
function look(name) {
  if (!started) return;
  number += 1;
  const at = `page-${String(number).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/giu, '-')}`;
  const { stdout } = spawnSync(dump, [String(started.pid)], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  writeFileSync(join(PATHS.shown, `${at}.txt`), stdout ?? '');
  picture(at);
}
async function part(name, action) {
  const since = Date.now();
  let missed = false;
  let said;
  try {
    said = `OK   ${name}: ${(await action()) ?? ''}`;
  } catch (error) {
    failures += 1;
    said = `MISS ${name}: ${error?.message ?? error}`;
    note(`${name}: ${error?.stack ?? error}`);
    missed = true;
  }
  console.log(`${said} (${Math.round((Date.now() - since) / 1000)} s)`);
  try {
    look(name);
  } catch (error) {
    console.log(`     no picture of ${name}: ${error?.message}`);
  }
  // A page that a miss left open may not spoil the next part.
  if (missed) started?.hands('press', '^Close$');
}
const KEY = /key/iu;
/** Everything up to the saved key, which this engine may not read. */
async function exceptTheKey(action) {
  try {
    await action();
    return 'with the saved key';
  } catch (error) {
    if (!KEY.test(error?.message ?? '')) throw error;
    return `everything before this: ${error.message}`;
  }
}
const planner = () =>
  readdirSync(PLANNER, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => {
      const path = join(file.parentPath, file.name);
      const sum = createHash('sha256').update(readFileSync(path)).digest('hex');
      return `${path.slice(PLANNER.length + 1).replace(/[0-9a-f-]{36}/gu, 'ID')} ${sum.slice(0, 12)}`;
    })
    .sort();
const put = async (version) => {
  // A miss can leave the app open, and no version goes in under a running one.
  if (appNow()) await quit();
  rmSync(TARGET.app, { force: true, recursive: true });
  if (version === '1.1.1') run('ditto', '-x', '-k', zip, '/Applications');
  else run('ditto', app, TARGET.app);
};
const press = (...words) =>
  need(started.hands(...words), `could not ${words.join(' ')}`);
const quit = async () => {
  await started.quit();
  await assertStopped('Something still runs');
};
async function open() {
  started = await openNew();
  await started.home();
}

await part('get 1.1.1', async () => {
  assertFresh(TARGET);
  await prepare(app, zip);
  await put('1.1.1');
});
await part('1.1.1 starts', async () => {
  started = await openNew();
  await started.firstPage();
});
await part('entries in 1.1.1', async () => {
  entries = await fill(started, secret, EARLIER);
  await quit();
  return planner().join(', ');
});
await part('1.1.2 starts with them', async () => {
  await put('1.1.2');
  await open();
});
await part('Settings first', () => assertSettingsFirst(started, NEWER));
await part('1.1.2 has everything', () =>
  exceptTheKey(() => assertKept(started, entries, NEWER))
);
await part('1.1.2 shows everything', () =>
  exceptTheKey(() => assertShown(started, entries))
);
await part('close Settings', () => {
  if (started.shows('^API Keys$', 1)) press('press', '^Close$');
});
await part('slides', () => addSlides(started));
await part('the first subtask', async () => {
  await addSubtask(started);
  return planner().join(', ');
});
await part('later changes', async () => {
  press('menu', 'Go', 'Tasks');
  press('click', '^Add a task$');
  run(PATHS.hands, 'type', 'After the subtask');
  run(PATHS.hands, 'key', '36');
  need(
    started.shows('^After the subtask$', 10),
    'The later task was not added'
  );
  const { list } = await addRecord(await engineOf(started, NEWER));
  need(list, 'The later record was not added');
  later = list;
  await quit();
});
await part('1.1.1 without the copy', async () => {
  const before = planner().join();
  await put('1.1.1');
  started = await openNew();
  need(
    started.shows('^Your planner needs a newer Tuturuuu$', 60),
    'It does not say that it needs a newer version'
  );
  look('needs-newer');
  await quit();
  need(planner().join() === before, 'It changed the planner');
  await put('1.1.2');
  await open();
});
await part('step 1: updates ask first', () => askFirst(started));
await part('step 2: go back to a copy', async () => {
  press('menu', 'File', 'Go back to a copy…');
  const COPY =
    '^Use the copy last changed .* · Requires a newer version than 1\\.0$';
  need(started.shows(COPY, 30), 'There is no such copy');
  await sleep(1000);
  look('copies');
  press('press', COPY);
  await started.home();
  await assertNoSubtask(started);
  need(
    !started.shows('^After the subtask$', 1),
    'The later task is still there'
  );
  await quit();
  return planner().join(', ');
});
await part('step 3: 1.1.1 in its place', async () => {
  await put('1.1.1');
  await open();
  await assertNoSubtask(started);
});
await part('1.1.1 has everything from before', () =>
  assertKept(started, entries, EARLIER)
);
await part('the later record stays', async () => {
  const session = await engineOf(started, EARLIER);
  need(await hasRecord(session, later), 'The later record is lost');
});
await part('the slides in 1.1.1', async () => {
  await started.openApp('Slides');
  need(started.shows('Rice and tea', 20), 'The slides are lost');
});
await part('1.1.1 asks before it updates', () =>
  assertAsksFirst('It updates without a question')
);
await part('the copies that 1.1.1 offers', async () => {
  press('menu', 'File', 'Go back to a copy…');
  await sleep(2500);
  look('copies-in-1.1.1');
  press('press', '^(?:Cancel|Close)$');
});
await part('1.1.1 quits', quit);
let slot;
let others;
/** Under this name the engine keeps keys. */
const SERVICE = 'com.tutur3u.lumen';
const again = async () => {
  await quit();
  await open();
};
await part('1.1.2 once more, with the key of 1.1.1', async () => {
  const keys = keysIn(
    run('security', 'dump-keychain', PATHS.keychain),
    SERVICE
  );
  need(keys.length === 1, 'There is another number of keys');
  const account = keys[0].split(' ')[0];
  const entry = ['-a', account, '-s', SERVICE, PATHS.keychain];
  run('security', 'delete-generic-password', ...entry);
  const engine = join(app, 'Contents/Resources/lumen/lumen');
  openEntry(engine, account, SERVICE, secret);
  await put('1.1.2');
  await open();
  await assertSavedKey(started, entries.key.active, NEWER);
});
await part('a new key is saved', async () => {
  slot = await addKey(started, madeUp(), NEWER);
});
await part('the new key after a restart', async () => {
  await again();
  await assertSavedKey(started, slot, NEWER);
});
await part('the new key is removed', async () => {
  others = await removeKey(started, slot, NEWER);
});
await part('it is still gone after a restart', async () => {
  await again();
  await assertRemovedKey(started, slot, others, NEWER, entries.key.active);
});
await part('the key of 1.1.1 is removed', async () => {
  others = await removeKey(started, entries.key.active, NEWER);
});
await part('that key is still gone after a restart', async () => {
  await again();
  await assertRemovedKey(started, entries.key.active, others, NEWER);
});
await part('1.1.2 quits', quit);
console.log(`Done, ${failures} missed`);
process.exit(failures ? 1 : 0);

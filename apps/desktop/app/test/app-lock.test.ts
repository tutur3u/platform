import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AppLock } from '../src/main/lock/app-lock.ts';
import { lockItems } from '../src/main/lock/lock-menu.ts';
import {
  type LockSettings,
  readLockSettings,
  writeLockSettings,
} from '../src/main/lock/settings.ts';
import {
  isLocked,
  onHeldUp,
  setLocked,
  whenOpen,
  whileOpen,
  whileOpenNow,
} from '../src/main/lock/state.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { lockText } = await import('../src/main/lock/text.ts');

const MINUTE = 60_000;
const ON: LockSettings = { on: true, after: 5, offered: true };
const settled = () => new Promise((resolve) => setImmediate(resolve));

function aLock(t: test.TestContext, settings: Partial<LockSettings> = {}) {
  setLocked(false);
  t.after(() => setLocked(false));
  const mac = {
    now: 0,
    idle: 0,
    inCall: false,
    inFront: true,
    active: true,
    full: false,
    saved: [] as LockSettings[],
    /** The boxes of macOS, oldest first. */
    boxes: [] as {
      what: string;
      after: number;
      yes: () => void;
      no: () => void;
      odd: (value: unknown) => void;
    }[],
  };
  const lock = new AppLock(
    { ...ON, ...settings },
    {
      prove: (what, after) =>
        new Promise((resolve, reject) => {
          mac.boxes.push({
            what,
            after,
            yes: () => resolve(true),
            no: () => reject(new Error('Canceled')),
            odd: (value) => resolve(value as boolean),
          });
        }),
      now: () => mac.now,
      idleSeconds: () => mac.idle,
      isInCall: () => mac.inCall,
      isInFront: () => mac.inFront,
      isActive: () => mac.active,
      save(next) {
        if (mac.full) throw new Error('ENOSPC');
        mac.saved.push(next);
      },
    }
  );
  const answer = async (say: 'yes' | 'no', box = mac.boxes.length - 1) => {
    mac.boxes[box]?.[say]();
    await settled();
  };
  const unlocked = async () => {
    void lock.unlock();
    await answer('yes');
    assert.equal(isLocked(), false);
  };
  return { lock, mac, answer, unlocked };
}

test('the app starts locked, and macOS alone opens it', async (t) => {
  const { lock, mac, answer } = aLock(t);
  assert.equal(isLocked(), true);
  lock.seen();
  lock.seen();
  assert.equal(mac.boxes.length, 1);
  await answer('no');
  assert.equal(isLocked(), true);
  assert.equal(lock.failed, true);
  // It comes by itself only once. After that somebody has to ask for it.
  lock.left();
  lock.came();
  assert.equal(mac.boxes.length, 1);
  void lock.unlock();
  mac.boxes.at(-1)?.odd('yes');
  await settled();
  assert.equal(isLocked(), true);
  void lock.unlock();
  await answer('yes');
  assert.equal(isLocked(), false);
  assert.equal(lock.failed, false);
});

test('nothing locks while it is off', (t) => {
  const { lock, mac } = aLock(t, { on: false });
  assert.equal(isLocked(), false);
  lock.lock('asleep');
  lock.lock('asked');
  lock.left();
  mac.now = 1e9;
  mac.idle = 1e6;
  lock.look();
  lock.came();
  assert.equal(isLocked(), false);
});

test('a yes from before the last lock opens nothing', async (t) => {
  const { lock, mac, answer } = aLock(t);
  void lock.unlock();
  lock.lock('asleep');
  await answer('yes', 0);
  assert.equal(isLocked(), true);
  // Somebody is back, and the box of this lock counts.
  lock.seen();
  assert.equal(mac.boxes.length, 2);
  await answer('yes', 1);
  assert.equal(isLocked(), false);
});

test('a box that never answers can be asked for again', async (t) => {
  const { lock, mac, answer } = aLock(t);
  void lock.unlock();
  void lock.unlock();
  assert.equal(mac.boxes.length, 1);
  mac.now = 30_000;
  void lock.unlock();
  assert.equal(mac.boxes.length, 2);
  await answer('yes', 1);
  assert.equal(isLocked(), false);
  await answer('no', 0);
  assert.equal(isLocked(), false);
});

test('"Lock Now" does not ask for the finger at once', async (t) => {
  const { lock, mac, unlocked } = aLock(t);
  await unlocked();
  lock.lock('asked');
  lock.seen();
  assert.equal(mac.boxes.length, 1);
  lock.left();
  lock.came();
  assert.equal(mac.boxes.length, 2);
});

test('it asks only if a window can be seen', (t) => {
  const { lock, mac } = aLock(t);
  mac.inFront = false;
  lock.seen();
  assert.equal(mac.boxes.length, 0);
  mac.inFront = true;
  lock.seen();
  assert.equal(mac.boxes.length, 1);
});

test('it locks after the chosen time in another app', async (t) => {
  const { lock, mac, unlocked } = aLock(t);
  await unlocked();
  lock.left();
  mac.now = 5 * MINUTE - 1;
  lock.look();
  lock.came();
  assert.equal(isLocked(), false);
  lock.left();
  mac.now += 5 * MINUTE;
  // Also if no timer ran meanwhile.
  lock.came();
  assert.equal(isLocked(), true);
});

test('"at once" means leaving, not reading', async (t) => {
  const { lock, mac, unlocked } = aLock(t, { after: 0 });
  await unlocked();
  mac.idle = 59;
  lock.look();
  assert.equal(isLocked(), false);
  lock.left();
  assert.equal(isLocked(), true);
});

test('it sees by itself that another app is in front', async (t) => {
  const { lock, mac, unlocked } = aLock(t);
  await unlocked();
  mac.active = false;
  lock.look();
  mac.now = 5 * 60_000 - 1;
  lock.look();
  assert.equal(isLocked(), false);
  mac.now += 1;
  lock.look();
  assert.equal(isLocked(), true);
});

test('a box of macOS that is open does not count as leaving', async (t) => {
  const { lock, mac, answer, unlocked } = aLock(t, { after: 0 });
  await unlocked();
  const ask = async (say: 'yes' | 'no') => {
    const change = lock.change({ after: 5 });
    mac.active = false;
    lock.look();
    mac.active = true;
    await answer(say);
    return change;
  };
  // After a no, nothing else would forget that it seemed to be away.
  assert.equal(await ask('no'), 'not-proven');
  lock.look();
  assert.equal(isLocked(), false);
  assert.equal(await ask('yes'), 'done');
  assert.equal(isLocked(), false);
});

test('a box that held up the app for too long locks it', async (t) => {
  const { lock, unlocked } = aLock(t);
  await unlocked();
  onHeldUp((ms) => lock.held(ms));
  t.after(() => onHeldUp(() => {}));
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const leave = (ms: number) =>
    whileOpenNow(() => {
      t.mock.timers.setTime(Date.now() + ms);
      return true;
    }, false);
  assert.equal(leave(5 * 60_000 - 1), true);
  assert.equal(isLocked(), false);
  // Whoever answers now may be somebody else.
  assert.equal(leave(5 * 60_000), false);
  assert.equal(isLocked(), true);
});

test('a clock that was set back hides no time', async (t) => {
  const { lock, unlocked } = aLock(t);
  await unlocked();
  onHeldUp((ms) => lock.held(ms));
  t.after(() => onHeldUp(() => {}));
  let day = 1e12;
  let run = 0;
  t.mock.method(Date, 'now', () => day);
  t.mock.method(performance, 'now', () => run);
  const answer = whileOpenNow(() => {
    day -= 60 * 60_000;
    run += 5 * 60_000;
    return true;
  }, false);
  assert.equal(answer, false);
  assert.equal(isLocked(), true);
});

test('the box of macOS is not another app', async (t) => {
  const { lock, answer } = aLock(t, { after: 0 });
  void lock.unlock();
  lock.left();
  await answer('yes');
  assert.equal(isLocked(), false);
  lock.look();
  lock.came();
  assert.equal(isLocked(), false);
  const change = lock.change({ after: 5 });
  lock.left();
  assert.equal(isLocked(), false);
  await answer('yes');
  assert.equal(await change, 'done');
});

test('it locks when nobody touches the Mac, but not in a call', async (t) => {
  const { lock, mac, unlocked } = aLock(t);
  await unlocked();
  mac.idle = 5 * 60;
  mac.inCall = true;
  lock.look();
  assert.equal(isLocked(), false);
  mac.inCall = false;
  lock.look();
  assert.equal(isLocked(), true);
  // Nobody is there, so no box waits for them.
  lock.seen();
  assert.equal(mac.boxes.length, 1);
});

test('off and a longer time need a proof, a shorter time does not', async (t) => {
  const { lock, mac, answer, unlocked } = aLock(t);
  assert.equal(await lock.change({ on: false }), 'not-proven');
  assert.equal(await lock.change({ after: 1 }), 'not-proven');
  await unlocked();
  assert.equal(await lock.change({ after: 1 }), 'done');
  assert.equal(mac.boxes.length, 1);
  for (const next of [{ after: 60 }, { on: false }]) {
    const refused = lock.change(next);
    await answer('no');
    assert.equal(await refused, 'not-proven');
  }
  assert.deepEqual(lock.settings, { ...ON, after: 1 });
  const off = lock.change({ on: false });
  await answer('yes');
  assert.equal(await off, 'done');
  assert.deepEqual(mac.saved.at(-1), { ...ON, on: false, after: 1 });
});

test('a time of a day locks at its last minute, whoever is in front', async (t) => {
  const DAY = 24 * 60 * 60_000;
  const { lock, mac, unlocked } = aLock(t, { after: 1440 });
  await unlocked();
  lock.left();
  mac.active = false;
  mac.now += DAY - 1;
  lock.look();
  assert.equal(isLocked(), false);
  mac.now += 1;
  lock.look();
  assert.equal(isLocked(), true);

  mac.active = true;
  lock.came();
  await unlocked();
  mac.idle = DAY / 1_000 - 1;
  lock.look();
  assert.equal(isLocked(), false);
  mac.idle += 1;
  lock.look();
  assert.equal(isLocked(), true);

  // Coming back a moment before the end begins a new day.
  await unlocked();
  mac.idle = 0;
  lock.left();
  mac.now += DAY - 1;
  lock.came();
  lock.left();
  mac.now += DAY - 1;
  lock.look();
  assert.equal(isLocked(), false);
  // Sleep, the lock screen and Lock Now never wait for the time.
  for (const why of ['asleep', 'asked'] as const) {
    lock.lock(why);
    assert.equal(isLocked(), true);
    await unlocked();
  }
});

test('the box of macOS names the time that was typed', async (t) => {
  const { lock, mac, answer, unlocked } = aLock(t);
  await unlocked();
  const typed = lock.change({ after: 95 });
  assert.deepEqual(
    [mac.boxes.at(-1)?.what, mac.boxes.at(-1)?.after],
    ['later', 95]
  );
  await answer('yes');
  assert.equal(await typed, 'done');
  const [en, vi] = [lockText('en'), lockText('vi')];
  assert.equal(en.later(95), 'lock only after 1 hour 35 minutes');
  assert.equal(vi.later(95), 'chỉ khóa sau 1 giờ 35 phút');
  assert.equal(en.later(1440), 'lock only after 24 hours');
  assert.equal(en.time(61), 'After 1 Hour 1 Minute');
  assert.equal(en.time(0), 'When Another App Is in Front');
  // The menu lists a typed time too, and only that one is chosen.
  const [, { submenu }] = lockItems(en, {
    ...{ settings: lock.settings, lockNow() {}, unlock() {} },
    ...{ turn: async () => {}, after: async () => {} },
  }) as [unknown, { submenu: { label?: string; checked?: boolean }[] }];
  const chosen = submenu.slice(1).filter(({ checked }) => checked);
  assert.deepEqual(
    chosen.map(({ label }) => label),
    ['After 1 Hour 35 Minutes']
  );
});

test('a proof for a setting does not count after a lock', async (t) => {
  const { lock, mac, answer, unlocked } = aLock(t);
  await unlocked();
  const off = lock.change({ on: false });
  lock.lock('asleep');
  await answer('yes');
  assert.equal(await off, 'not-proven');
  assert.equal(isLocked(), true);
  assert.equal(lock.settings.on, true);
  assert.equal(mac.saved.length, 0);
});

test('without a proof the lock never goes on, so nobody is shut out', async (t) => {
  const { lock, answer } = aLock(t, { on: false });
  const on = lock.change({ on: true });
  await answer('no');
  assert.equal(await on, 'not-proven');
  assert.equal(lock.settings.on, false);
});

test('a setting that can’t be saved stays as it was', async (t) => {
  const { lock, mac, answer, unlocked } = aLock(t);
  await unlocked();
  mac.full = true;
  const off = lock.change({ on: false });
  await answer('yes');
  assert.equal(await off, 'not-saved');
  assert.equal(lock.settings.on, true);
});

test('the app offers the lock once', (t) => {
  const { lock, mac } = aLock(t, { on: false, offered: false });
  mac.idle = 10;
  lock.look();
  mac.now = MINUTE;
  mac.full = true;
  assert.equal(lock.mayOffer(), false);
  mac.full = false;
  assert.equal(lock.mayOffer(), true);
  assert.equal(lock.mayOffer(), false);
  assert.equal(mac.saved.length, 1);
});

test('the offer waits until no key can be meant for something else', (t) => {
  const { lock, mac } = aLock(t, { on: false, offered: false });
  const offers = (change: Partial<typeof mac>) => {
    const before = { ...mac };
    Object.assign(mac, change);
    const yes = lock.mayOffer();
    Object.assign(mac, before);
    return yes;
  };
  mac.idle = 10;
  assert.equal(offers({ now: MINUTE }), false, 'nobody saw it in front yet');
  lock.look();
  assert.equal(offers({ now: MINUTE - 1 }), false);
  // The minute starts again whenever the app comes to the front.
  mac.now = MINUTE;
  lock.left();
  lock.came();
  lock.look();
  assert.equal(offers({}), false);
  mac.now += 1_000;
  mac.inFront = false;
  lock.look();
  mac.inFront = true;
  mac.now += MINUTE - 1_000;
  lock.look();
  assert.equal(offers({}), false, 'another window had the keyboard');
  mac.now += MINUTE;
  assert.equal(offers({ idle: 4 }), false, 'somebody may be typing');
  assert.equal(offers({ idle: 31 }), false, 'nobody may be there');
  assert.equal(offers({ inCall: true }), false);
  assert.equal(offers({ inFront: false }), false);
  assert.equal(mac.saved.length, 0);
  assert.equal(offers({}), true);
});

test('the box of macOS names what a yes is for', async (t) => {
  const { lock, mac, answer, unlocked } = aLock(t);
  await unlocked();
  for (const next of [{ after: 60 }, { on: false }, { on: true }]) {
    const change = lock.change(next);
    await answer('yes');
    assert.equal(await change, 'done');
  }
  assert.deepEqual(
    mac.boxes.map(({ what, after }) => [what, after]),
    [
      ['open', 5],
      ['later', 60],
      ['off', 60],
      ['on', 60],
    ]
  );
});

test('the setting is kept, and a damaged one locks', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'lock-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'app-lock.json');
  assert.equal(readLockSettings(file).on, false);
  writeLockSettings(file, { ...ON, after: 15 });
  assert.deepEqual(readLockSettings(file), { ...ON, after: 15 });
  for (const after of [0, 1, 5, 60, 95, 1440]) {
    writeLockSettings(file, { ...ON, after });
    assert.deepEqual(readLockSettings(file), { ...ON, after });
  }
  for (const after of [1441, -1, 1.5]) {
    writeLockSettings(file, { ...ON, after });
    assert.equal(readLockSettings(file).damaged, true);
  }
  writeLockSettings(file, { ...ON, after: 15 });
  assert.deepEqual(readdirSync(folder), ['app-lock.json']);

  for (const text of [
    '',
    'null',
    '{}',
    '[]',
    '{"on":false}',
    '{"on":"no","after":5,"offered":true}',
    '{"on":false,"after":1e9,"offered":true}',
  ]) {
    writeFileSync(file, text);
    assert.equal(readLockSettings(file).on, true, text);
  }
  // Writing into a file keeps the mode that it was made with.
  assert.equal(statSync(file).mode & 0o777, 0o600);
  if (process.getuid?.() !== 0) {
    writeLockSettings(file, { ...ON, on: false });
    chmodSync(file, 0);
    assert.equal(readLockSettings(file).on, true);
    chmodSync(file, 0o600);
  }

  // Opened with the password, it is a good file again.
  const { mac, unlocked } = aLock(t, readLockSettings(join(folder, '.')));
  assert.equal(isLocked(), true);
  await unlocked();
  assert.deepEqual(mac.saved, [ON]);
});

test('an answer counts only if nothing was locked in between', async (t) => {
  t.after(() => setLocked(false));
  setLocked(false);
  assert.equal(await whileOpen(async () => 'yes', 'no'), 'yes');
  let stopped = false;
  let say = (_answer: string) => {};
  const asked = whileOpen((signal) => {
    signal.addEventListener('abort', () => {
      stopped = true;
    });
    return new Promise<string>((resolve) => {
      say = resolve;
    });
  }, 'no');
  setLocked(true);
  assert.equal(stopped, true);
  // Open again already, but it was somebody's chance to press the button.
  setLocked(false);
  say('yes');
  assert.equal(await asked, 'no');
  const locksMeanwhile = () => {
    setLocked(true);
    setLocked(false);
    return true;
  };
  assert.equal(whileOpenNow(locksMeanwhile, false), false);
  setLocked(true);
  const never = () => assert.fail('asked while locked');
  assert.equal(await whileOpen(never, 'no'), 'no');
  assert.equal(whileOpenNow(never, 'no'), 'no');

  let isOpen = false;
  void whenOpen().then(() => {
    isOpen = true;
  });
  setLocked(true);
  await settled();
  assert.equal(isOpen, false);
  setLocked(false);
  await settled();
  assert.equal(isOpen, true);
});

/** Every file of the main process, with its text. */
const sources = () => {
  const root = new URL('../src/main/', import.meta.url);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({
      name,
      text: readFileSync(new URL(name, root), 'utf8'),
    }));
};
const filesWith = (pattern: RegExp) =>
  sources()
    .filter(({ text }) => pattern.test(text))
    .map(({ name }) => name)
    .sort();

test('no other part of the app can open the lock or go around it', () => {
  assert.deepEqual(filesWith(/\bsetLocked\b/), [
    'lock/app-lock.ts',
    'lock/state.ts',
  ]);
  assert.deepEqual(filesWith(/\bpromptTouchID\b/), ['lock/prepare.ts']);
  // Every window has the cover.
  // Locking closes the sheet for every key, also Val's: `key-over-settings.test.ts`.
  assert.deepEqual(filesWith(/new (?:BaseWindow|BrowserWindow)\b/), [
    'key-window/sheet.ts',
    'lock/curtain.ts',
    'lumen/recovery-window.ts',
  ]);
  assert.deepEqual(filesWith(/\.contentView\b/), ['lock/curtain.ts']);
  // Whoever adds one of these decides first what it shows while locked.
  // The alarm of Track: the lock closes its notices, and none comes until
  // somebody has unlocked the app (`track-habits.test.ts`).
  assert.deepEqual(
    filesWith(/\b(?:Notification|Tray|globalShortcut|TouchBar|setBadge)\b/),
    ['habits/tracker-clock.ts']
  );
});

test('the own pages reach nothing of a locked app', () => {
  const text = (name: string) =>
    sources().find((source) => source.name === name)?.text ?? '';
  // What this Mac keeps, and what Lumen keeps.
  assert.match(
    text('main.ts'),
    /calls: createOwnCalls\(\n {6}\[\n[^]*?\n {6}\],\n {6}\(\) => !isLocked\(\),\n/
  );
  const hosts = sources().flatMap(({ name, text }) =>
    [...text.matchAll(/\bisOpen: (?!\(\) => boolean)(.*),/g)].map(
      ([, answer]) => [name, answer]
    )
  );
  assert.ok(hosts.some(([name]) => name === 'pages/own-pages.ts'));
  // The profile menu only says whether it is open itself.
  const menu = hosts.filter(([name]) => name === 'profile/profile.ts');
  assert.deepEqual(menu, [['profile/profile.ts', '() => menu !== null']]);
  for (const [name, answer] of hosts)
    if (name !== 'profile/profile.ts')
      assert.equal(answer, '() => !isLocked()', name);
});

test('Chat asks Lumen before every change', () => {
  const main = sources().find(({ name }) => name === 'main.ts')?.text ?? '';
  // Lumen looks at the app's own files again. No Lumen means no.
  assert.deepEqual(main.match(/\bmaySend\b.*/g), [
    'maySend: async () => (await lumen?.maySend()) ?? false,',
  ]);
});

/** The calls that this place in the text stands in, the nearest one first. */
const callsAround = (text: string, at: number): string[] => {
  const calls: string[] = [];
  let closed = 0;
  for (let index = at - 1; index >= 0; index -= 1) {
    if (text[index] === ')') closed += 1;
    if (text[index] !== '(') continue;
    if (closed > 0) closed -= 1;
    else calls.push(/[\w.]*$/.exec(text.slice(0, index))?.[0] ?? '');
  }
  return calls;
};

/** The boxes of the system in a source that do not ask the lock first. */
function boxesPastLock(source: string): string[] {
  const text = source.replace(/^\s*\/\/.*$|\/\*[^]*?\*\//gm, '');
  const imports = /^import [^;]*;/gm;
  const hasDialog = text.match(imports)?.some((one) => /\bdialog\b/.test(one));
  const code = text.replace(imports, '');
  const asksLock = (at: number, box: string) => {
    if (callsAround(code, at).some((call) => /^whileOpen(Now)?$/.test(call)))
      return true;
    // Or it has a name, which goes to the lock and nowhere else.
    const before = code.slice(0, at);
    const name = /\bconst (\w+) = \(\) =>\s*$/.exec(before)?.[1];
    if (!name) return false;
    const line = before.lastIndexOf(`const ${name} =`);
    const space = line - before.lastIndexOf('\n', line) - 1;
    const rest = code.slice(at + box.length);
    // Up to the end of the block in which the name is known.
    const end = rest.search(new RegExp(`\\n {0,${space - 1}}\\S`));
    const uses = rest.slice(0, end).split(new RegExp(`\\b${name}\\b`));
    return (
      uses.length > 1 &&
      uses.slice(0, -1).every((part) => /\bwhileOpen(Now)?\(\s*$/.test(part))
    );
  };
  return [...code.matchAll(/\bdialog\b(\s*\.\s*show\w+\()?/g)]
    .filter(({ 0: box, 1: shows, index }) =>
      // Any other use could give it a second name.
      shows ? !asksLock(index, box) : hasDialog
    )
    .map(({ index }) => code.slice(index).split('\n', 2).join('').trim());
}

test('every box of the system knows the lock', () => {
  // This one shows nothing of anybody.
  const plain = ['lock/ask-first.ts'];
  let known = 0;
  for (const { name, text } of sources()) {
    const past = boxesPastLock(text);
    if (plain.includes(name)) known += past.length;
    else assert.deepEqual(past, [], name);
  }
  // The rule still sees the one that does without the lock.
  assert.equal(known, plain.length);
});

test('a box without the lock is seen beside others that have it', () => {
  const from = "import { dialog } from 'electron';\n";
  const past = (code: string) => boxesPastLock(from + code).length;
  const box = 'dialog.showSaveDialog(window, {})';
  assert.equal(past(`whileOpen(async () => (await ${box}).filePath, '');`), 0);
  assert.equal(past(`whileOpenNow(() => ${box}, 0);`), 0);
  assert.equal(past(`  const ask = () => ${box};\n  whileOpen(ask, 0);\n}`), 0);
  // One more question to the lock elsewhere does not make up for it.
  assert.equal(past(`whileOpen(first, 0); whileOpen(next, 0); ${box};`), 1);
  assert.equal(past(`  const ask = () => ${box};\n  ask();\n}`), 1);
  assert.equal(
    past(`  const ask = () => ${box};\n  whileOpen(ask, 0);\n  ask();\n}`),
    1
  );
  assert.equal(
    past(`{\n  const ask = () => ${box};\n}\nwhileOpen(ask, 0);`),
    1
  );
  assert.equal(past('const { showSaveDialog } = dialog;'), 1);
});

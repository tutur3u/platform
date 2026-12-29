import assert from 'node:assert/strict';
import {
  closeSync,
  existsSync,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { beginAnswer } from '../src/main/engine/answers.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { setLocked } from '../src/main/lock/state.ts';
import type { Contract } from '../src/main/lumen/engine.ts';
import {
  createLumenService,
  type LumenServiceHost,
} from '../src/main/lumen/service.ts';
import {
  aFolder,
  aProgram,
  isRunning,
  letSay,
  runningOf,
  until,
} from './lumen-help.ts';

const noWindows = { skip: process.platform === 'win32', timeout: 60_000 };
/** What the stand-in says of itself. */
const STAND_IN: Contract = { version: '0.0.1', format: 23 };

function aService(t: test.TestContext, more: Partial<LumenServiceHost> = {}) {
  const folder = join(aFolder(t), 'Lumen');
  const program = more.engine ?? aProgram(t);
  const asked: { message: string; buttons: string[] }[] = [];
  const checks = { count: 0, why: null as string | null, button: 0 };
  const service = createLumenService({
    folder,
    engine: program,
    keychain: false,
    offline: true,
    language: 'en',
    contract: STAND_IN,
    async refused() {
      checks.count += 1;
      return checks.why;
    },
    async ask(question) {
      asked.push(question);
      return checks.button;
    },
    ...more,
  });
  t.after(async () => {
    setLocked(false);
    await service.close();
  });
  const data = join(folder, 'data');
  const pid = (): number =>
    JSON.parse(readFileSync(join(data, 'lumen.pid'), 'utf8')).pid;
  return { service, folder, data, program, asked, checks, pid };
}

test(
  'nothing starts by itself, and two calls share one engine',
  noWindows,
  async (t) => {
    const { service, folder, program, checks } = aService(t);
    const before = service.session;
    assert.equal(before, null);
    assert.equal(existsSync(folder), false);
    assert.equal(checks.count, 0);
    assert.equal(await service.maySend(), false);

    assert.deepEqual(await Promise.all([service.open(), service.open()]), [
      true,
      true,
    ]);
    const { session } = service;
    assert.ok(session);
    // The guardian, the engine and what the engine started, once each.
    assert.equal(
      runningOf(program).filter((line) => line.includes('stand-in.cjs')).length,
      1
    );
    assert.equal(await service.open(), true);
    assert.equal(service.session, session);
    assert.equal(await service.maySend(), true);

    // It has heard before its start that it reaches nobody else.
    const answer = await fetch(`${session.origin}/api/meta`, {
      headers: { 'x-lumen-token': session.secret },
    });
    const { env } = (await answer.json()) as { env: Record<string, string> };
    assert.equal(env.LUMEN_OFFLINE, '1');

    await service.close();
    assert.equal(service.session, null);
    assert.deepEqual(runningOf(program), []);
  }
);

test('without a clear yes there is no engine', noWindows, async (t) => {
  const { service, folder, checks } = aService(t);
  for (const why of ['arguments', 'signature', 'slow', 'source']) {
    checks.why = why;
    assert.equal(await service.open(), false, why);
    assert.equal(existsSync(folder), false, why);
  }
  const broken = aService(t, {
    refused: () => Promise.reject(new Error('no answer')),
  });
  assert.equal(await broken.service.open(), false);
  assert.equal(existsSync(broken.folder), false);
});

test(
  'a yes that is taken back during the start ends the engine',
  noWindows,
  async (t) => {
    let count = 0;
    const { service, program } = aService(t, {
      refused: async () => (++count > 1 ? 'signature' : null),
    });
    assert.equal(await service.open(), false);
    assert.equal(count, 2);
    assert.equal(service.session, null);
    assert.deepEqual(runningOf(program), []);
  }
);

test(
  'an engine that is another one is ended before anybody can use it',
  noWindows,
  async (t) => {
    for (const says of [
      { desktopService: undefined },
      { desktopService: '1' },
      { desktopService: 2 },
      { background: undefined },
      { background: true },
      { background: 0 },
      { format: undefined },
      { format: 22 },
      { format: 24 },
      { format: '23' },
      { version: '0.0.2' },
    ]) {
      const { service, data, program } = aService(t);
      // A field without a value is not in the answer at all.
      const told = Object.fromEntries(
        Object.entries(says).map(([name, value]) => [name, value ?? null])
      );
      letSay(data, 'meta.json', told);
      assert.equal(await service.open(), false, JSON.stringify(says));
      assert.equal(service.session, null);
      assert.deepEqual(runningOf(program), []);
    }
    // A run from source knows neither number, but still what the engine is.
    const none = { version: null, format: null };
    const right = aService(t, { contract: none });
    assert.equal(await right.service.open(), true);
    const wrong = aService(t, { contract: none });
    letSay(wrong.data, 'meta.json', { desktopService: 0 });
    assert.equal(await wrong.service.open(), false);
    const busy = aService(t, { contract: none });
    letSay(busy.data, 'meta.json', { background: true });
    assert.equal(await busy.service.open(), false);
  }
);

test(
  'after a crash nobody keeps its secret, and the next call starts another',
  noWindows,
  async (t) => {
    const { service, pid } = aService(t);
    assert.equal(await service.open(), true);
    const secret = service.session?.secret;
    const first = pid();
    process.kill(first, 'SIGKILL');
    assert.ok(await until(() => service.session === null));
    assert.equal(await service.maySend(), false);
    assert.equal(await service.open(), true);
    assert.notEqual(service.session?.secret, secret);
    assert.notEqual(pid(), first);
    assert.equal(isRunning(first), false);
  }
);

test(
  'a lock ends a start that is under way, and none begins behind it',
  noWindows,
  async (t) => {
    const { service, data, program } = aService(t);
    const opening = service.open();
    assert.ok(await until(() => existsSync(data)));
    setLocked(true);
    assert.equal(await opening, false);
    assert.equal(service.session, null);
    assert.ok(await until(() => runningOf(program).length === 0));
    assert.equal(await service.open(), false);
    assert.deepEqual(runningOf(program), []);

    setLocked(false);
    assert.equal(await service.open(), true);
    const { session } = service;
    // It may be writing an answer, so a lock leaves one that runs alone.
    setLocked(true);
    await sleep(50);
    assert.equal(service.session, session);
  }
);

test('closing during the start leaves nothing', noWindows, async (t) => {
  const { service, data, program } = aService(t);
  const opening = service.open();
  assert.ok(await until(() => existsSync(data)));
  await service.close();
  assert.equal(await opening, false);
  assert.equal(service.session, null);
  assert.deepEqual(runningOf(program), []);
  assert.equal(await service.open(), true);
});

test(
  'files of the app that have changed end it, a busy computer does not',
  noWindows,
  async (t) => {
    const { service, checks, program } = aService(t);
    assert.equal(await service.open(), true);
    const now = Date.now;
    t.after(() => {
      Date.now = now;
    });
    checks.why = 'signature';
    // Asked a moment ago, so that answer still counts.
    assert.equal(await service.maySend(), true);
    Date.now = () => now() + 11 * 60_000;
    checks.why = 'slow';
    assert.equal(await service.maySend(), true);
    // A key needs a clear yes, not only no clear no.
    assert.equal(await service.maySendKey(), false);
    checks.why = null;
    assert.equal(await service.maySendKey(), true);
    // Asked a moment ago, so it takes as long again until it is asked anew.
    Date.now = () => now() + 22 * 60_000;
    checks.why = 'signature';
    assert.equal(await service.maySend(), false);
    assert.equal(service.session, null);
    assert.ok(await until(() => runningOf(program).length === 0));
  }
);

test(
  'a running answer is asked about before the window closes',
  noWindows,
  async (t) => {
    const { service, data, asked, checks } = aService(t);
    assert.equal(await service.mayClose(), true);
    assert.equal(await service.open(), true);
    letSay(data, 'answers.json', [{ state: 'done' }]);
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 0);
    for (const state of ['waiting', 'writing']) {
      letSay(data, 'answers.json', [{ state: 'done' }, { state }]);
      checks.button = 0;
      assert.equal(await service.mayClose(), false, state);
      checks.button = 1;
      assert.equal(await service.mayClose(), true, state);
    }
    assert.equal(asked.length, 4);
    for (const { message } of asked) assert.match(message, /still writing/);
    // An answer that nobody can read may stand for one that is being written.
    letSay(data, 'answers.json', { state: 'done' });
    checks.button = 0;
    assert.equal(await service.mayClose(), false);
    assert.equal(asked.at(-1)?.message, 'Chat isn’t responding.');

    const other = aService(t, { language: 'vi' });
    assert.equal(await other.service.open(), true);
    letSay(other.data, 'answers.json', [{ state: 'writing' }]);
    await other.service.mayClose();
    assert.match(other.asked[0]?.message ?? '', /đang viết/);
  }
);

test(
  'an engine that is late is asked once more, and nobody is told that it writes',
  noWindows,
  async (t) => {
    const { service, data, asked, checks } = aService(t);
    assert.equal(await service.open(), true);
    const silent = () =>
      JSON.parse(readFileSync(join(data, 'silent.json'), 'utf8'));
    // The second answer counts, and the person sees no question.
    letSay(data, 'silent.json', 1);
    assert.equal(await service.mayClose(), true);
    assert.equal(silent(), 0);
    assert.equal(asked.length, 0);
    // It is late, and it does write.
    letSay(data, 'answers.json', [{ state: 'writing' }]);
    letSay(data, 'silent.json', 1);
    assert.equal(await service.mayClose(), false);
    assert.match(asked[0]?.message ?? '', /still writing/);
    // It never answers. It is asked twice, and the person decides.
    letSay(data, 'silent.json', 5);
    assert.equal(await service.mayClose(), false);
    assert.equal(silent(), 3);
    checks.button = 1;
    assert.equal(await service.mayClose(), true);
    assert.equal(silent(), 1);
    assert.deepEqual(
      asked.slice(1).map(({ message }) => message),
      ['Chat isn’t responding.', 'Chat isn’t responding.']
    );
    assert.deepEqual(asked[1]?.buttons, ['Go back', 'Leave anyway']);

    const other = aService(t, { language: 'vi' });
    assert.equal(await other.service.open(), true);
    letSay(other.data, 'silent.json', 2);
    assert.equal(await other.service.mayClose(), false);
    assert.equal(other.asked[0]?.message, 'Chat không phản hồi.');
  }
);

test(
  'an engine that ends while the window closes brings no question',
  noWindows,
  async (t) => {
    const { service, data, asked, pid } = aService(t);
    assert.equal(await service.open(), true);
    letSay(data, 'silent.json', 9);
    const closing = service.mayClose();
    assert.ok(
      await until(() => readFileSync(join(data, 'silent.json'), 'utf8') !== '9')
    );
    process.kill(pid(), 'SIGKILL');
    assert.equal(await closing, true);
    assert.equal(asked.length, 0);
  }
);

test(
  'each start gets a new record that only this person can read',
  noWindows,
  async (t) => {
    const { service, folder } = aService(t);
    mkdirSync(folder, { recursive: true });
    const elsewhere = join(aFolder(t), 'elsewhere');
    // It leads to a file that isn't there, and nobody makes it.
    symlinkSync(elsewhere, join(folder, 'engine.log'));
    assert.equal(await service.open(), true);
    const log = join(folder, 'engine.log');
    const record = openSync(log, 'r+');
    try {
      assert.equal(fstatSync(record).mode & 0o777, 0o600);
      assert.equal(existsSync(elsewhere), false);
      await service.close();
      ftruncateSync(record);
      writeSync(record, 'the last start', 0);
    } finally {
      closeSync(record);
    }
    assert.equal(await service.open(), true);
    assert.equal(
      readFileSync(join(folder, 'engine.previous.log'), 'utf8'),
      'the last start'
    );
  }
);

/** Made-up samples beside the program, as the app brings them. */
function giveSamples(program: string) {
  const samples = join(dirname(program), 'samples');
  mkdirSync(samples);
  writeFileSync(join(samples, `${'a'.repeat(64)}.zip`), 'made up');
}

/** Every file below a folder with what is in it. */
const contents = (folder: string) =>
  (readdirSync(folder, { recursive: true }) as string[])
    .filter((name) => statSync(join(folder, name)).isFile())
    .sort()
    .map((name) => [name, readFileSync(join(folder, name), 'utf8')]);

test(
  'data that was kept here and is gone gets no new data in its place',
  noWindows,
  async (t) => {
    const { service, folder, data, program } = aService(t);
    assert.equal(await service.open(), true);
    await service.close();
    assert.ok(existsSync(join(folder, 'kept-data')));

    renameSync(data, join(folder, 'moved'));
    const before = contents(folder);
    assert.equal(await service.open(), false);
    assert.equal(existsSync(data), false);
    assert.deepEqual(contents(folder), before);
    // The folder is there again, but what was in it is not.
    mkdirSync(data);
    assert.equal(await service.open(), false);
    assert.deepEqual(readdirSync(data), []);
    assert.deepEqual(contents(folder), before);
    assert.deepEqual(runningOf(program), []);

    renameSync(join(folder, 'moved/lumen.db'), join(data, 'lumen.db'));
    assert.equal(await service.open(), true);
  }
);

test('what an older version opened is missed as well', noWindows, async (t) => {
  const { service, folder, data } = aService(t);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'used'), '1 1');
  assert.equal(await service.open(), false);
  assert.equal(existsSync(data), false);
  assert.deepEqual(contents(folder), [['used', '1 1']]);
});

test(
  'an engine that refuses damaged data leaves it as it was',
  noWindows,
  async (t) => {
    const { service, data, program } = aService(t, {
      engine: aProgram(t, 'process.exit(74);'),
    });
    mkdirSync(join(data, 'workspaces/one'), { recursive: true });
    writeFileSync(join(data, 'lumen.db'), 'not a database');
    writeFileSync(join(data, 'workspaces/one/lumen.db'), 'made up');
    writeFileSync(join(data, 'lumen.pid'), '{"pid":0}');
    // They are for a first start, so nothing comes beside data that is there.
    giveSamples(program);
    const before = contents(data);
    for (const time of ['first', 'again']) {
      assert.equal(await service.open(), false, time);
      assert.equal(service.session, null);
      assert.deepEqual(contents(data), before, time);
    }
    assert.deepEqual(runningOf(program), []);
  }
);

test(
  'an empty database where data was kept is no first start',
  noWindows,
  async (t) => {
    // As SQLite leaves it when nobody has put anything in: no format yet.
    const blank = Buffer.alloc(4_096);
    blank.write('SQLite format 3');
    blank[18] = 2;
    blank[19] = 2;
    const short = Buffer.alloc(60);
    for (const mark of ['kept-data', 'used'])
      for (const [what, left] of Object.entries({
        empty: Buffer.alloc(0),
        blank,
        short,
        other: Buffer.alloc(4_096, 7),
      })) {
        const { service, folder, data, program } = aService(t);
        giveSamples(program);
        mkdirSync(data, { recursive: true });
        writeFileSync(join(folder, mark), '');
        writeFileSync(join(data, 'lumen.db'), left);
        const before = contents(folder);
        for (const time of ['first', 'again']) {
          const why = `${mark}, ${what}, ${time}`;
          assert.equal(await service.open(), false, why);
          assert.equal(service.session, null, why);
          assert.deepEqual(contents(folder), before, why);
        }
        assert.deepEqual(runningOf(program), []);
      }
  }
);

test(
  'no page reaches an engine whose data could not be noted',
  noWindows,
  async (t) => {
    const { service, folder, data, program } = aService(t);
    // Nobody can write beside the data.
    letSay(data, 'closes.json', 0o500);
    assert.equal(await service.open(), false);
    assert.equal(service.session, null);
    assert.equal(existsSync(join(folder, 'kept-data')), false);
    assert.ok(await until(() => runningOf(program).length === 0));

    // The data is there, so the next start goes on with it and notes it.
    rmSync(join(data, 'closes.json'));
    const before = readFileSync(join(data, 'lumen.db'));
    assert.equal(await service.open(), true);
    assert.ok(existsSync(join(folder, 'kept-data')));
    assert.deepEqual(readFileSync(join(data, 'lumen.db')), before);
  }
);

test(
  'a note that was not kept for good is not enough the next time either',
  noWindows,
  async (t) => {
    const { service, folder, data, program } = aService(t);
    // The note can be written, but the folder can't be opened to keep it.
    letSay(data, 'closes.json', 0o300);
    for (const time of ['first', 'again']) {
      assert.equal(await service.open(), false, time);
      assert.equal(service.session, null, time);
      assert.ok(existsSync(join(folder, 'kept-data')), time);
      assert.ok(await until(() => runningOf(program).length === 0));
    }
    rmSync(join(data, 'closes.json'));
    assert.equal(await service.open(), true);
  }
);

test(
  'nothing is put beside a part of a copy that somebody put back',
  noWindows,
  async (t) => {
    // Without a note of ours and without the main file, as a copy that broke
    // off leaves it. The engine refuses it, and the samples are lying ready.
    for (const left of [
      'lumen.db-wal',
      'lumen.pid',
      'workspaces/one/lumen.db',
    ]) {
      const { service, folder, data, program } = aService(t, {
        engine: aProgram(t, 'process.exit(74);'),
      });
      giveSamples(program);
      mkdirSync(dirname(join(data, left)), { recursive: true });
      writeFileSync(join(data, left), 'made up');
      const before = readdirSync(data, { recursive: true }).sort();
      for (const time of ['first', 'again']) {
        const why = `${left}, ${time}`;
        assert.equal(await service.open(), false, why);
        assert.equal(service.session, null, why);
        assert.deepEqual(
          readdirSync(data, { recursive: true }).sort(),
          before,
          why
        );
        assert.equal(readFileSync(join(data, left), 'utf8'), 'made up', why);
      }
      assert.equal(existsSync(join(folder, 'kept-data')), false);
      assert.deepEqual(runningOf(program), []);
    }
  }
);

test(
  'a link anywhere around the folder opens nothing',
  noWindows,
  async (t) => {
    const elsewhere = aFolder(t);
    const old = join(elsewhere, 'app/Lumen/samples-only/data');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'here.txt'), 'made up');
    const around = aFolder(t);
    symlinkSync(elsewhere, join(around, 'link'));
    const folder = join(around, 'link/app/Lumen');
    const before = contents(elsewhere);
    const { service, program } = aService(t, { folder });
    assert.equal(await service.open(), false);
    assert.deepEqual(contents(elsewhere), before);
    assert.deepEqual(readdirSync(join(elsewhere, 'app/Lumen')), [
      'samples-only',
    ]);
    assert.deepEqual(runningOf(program), []);
  }
);

test(
  'an unattended quit waits longer only after rest and never asks',
  noWindows,
  async (t) => {
    const reasons: string[] = [];
    const { service, data, asked } = aService(t, {
      idleSeconds: () => 3600,
      report(reason, milliseconds) {
        assert.ok(milliseconds >= 0);
        reasons.push(reason);
      },
    });
    assert.equal(await service.open(), true);
    letSay(data, 'silent.json', 2);
    assert.equal(await service.mayClose(true), true);
    assert.deepEqual(reasons, ['late', 'late', 'clear']);
    letSay(data, 'answers.json', [{ state: 'waiting' }]);
    assert.equal(await service.mayClose(true), false);
    assert.equal(await service.mayClose(true), false);
    assert.equal(asked.length, 0);
    assert.equal(await service.mayClose(), false);
    assert.equal(asked.length, 1);
    assert.deepEqual(reasons.slice(3), ['writing', 'writing', 'writing']);
  }
);

test(
  'native idle quit does not depend on an engine reply',
  noWindows,
  async (t) => {
    const { service, data, asked } = aService(t, { nativeChatOnly: true });
    assert.ok(await service.open());
    const engine = service.session;
    assert.ok(engine);
    letSay(data, 'silent.json', 9);
    assert.equal(await service.mayClose(), true);
    assert.equal(readFileSync(join(data, 'silent.json'), 'utf8'), '9');
    assert.equal(asked.length, 0);
    const first = beginAnswer(engine, 'project');
    const second = beginAnswer(engine, 'project');
    assert.ok(first && second);
    first.accepted();
    second.accepted();
    first.finished();
    first.finished();
    letSay(data, 'silent.json', 0);
    letSay(data, 'answers.json', [{ state: 'writing' }]);
    assert.equal(await service.mayClose(), false);
    assert.match(asked[0]?.message ?? '', /still writing/);
    second.finished();
    letSay(data, 'silent.json', 9);
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 1);
  }
);

test(
  'a pending send or uncertain transfer keeps quit guarded',
  noWindows,
  async (t) => {
    const { service, data, asked } = aService(t, { nativeChatOnly: true });
    assert.ok(await service.open());
    const engine = service.session;
    assert.ok(engine);
    const pending = beginAnswer(engine, 'project');
    assert.ok(pending);
    letSay(data, 'answers.json', []);
    assert.equal(await service.mayClose(), false);
    pending.failed(false);
    letSay(data, 'silent.json', 2);
    assert.equal(await service.mayClose(), false);
    assert.deepEqual(
      asked.map((q) => q.message),
      Array(2).fill('Chat isn’t responding.')
    );
    await service.close();
    assert.ok(await service.open());
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 2);
  }
);

test(
  'local policy and lock prevent launch, then a deliberate retry shares one start',
  noWindows,
  async (t) => {
    let off = true;
    const { service, checks, folder } = aService(t, { disabled: () => off });
    assert.equal(await service.open(), false);
    off = false;
    setLocked(true);
    assert.equal(await service.open(), false);
    assert.equal(checks.count, 0);
    assert.equal(existsSync(folder), false);
    setLocked(false);
    checks.why = 'signature';
    assert.equal(await service.open(), false);
    checks.why = null;
    const start = service.open();
    assert.equal(service.open(), start);
    assert.equal(await start, true);
    off = true;
    assert.equal(service.session, null);
    assert.equal(await service.open(), false);
    assert.equal(await service.maySendKey(), false);
    assert.equal(await service.maySend(), false);
  }
);

test('only live callers can complete a pending start', noWindows, async (t) => {
  for (const second of [false, true]) {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const { service, folder } = aService(t, {
      async refused() {
        entered.resolve();
        await resume.promise;
        return null;
      },
    });
    let first = true;
    let other = second;
    const one = service.open(() => first);
    await entered.promise;
    const two = service.open(() => other);
    first = false;
    resume.resolve();
    assert.deepEqual(await Promise.all([one, two]), [second, second]);
    other = false;
    assert.equal(Boolean(service.session), second);
    if (!second) assert.equal(existsSync(folder), false);
    await service.close();
  }
});

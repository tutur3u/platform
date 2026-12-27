import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  endLeftOver,
  EngineRefused,
  type EngineOptions,
  isLeftOut,
  ownPort,
  type Session,
  startEngine,
  surroundings,
  throwAway,
} from '../src/main/lumen/engine.ts';
import {
  aFolder,
  aProgram,
  isRunning,
  REAL_ENGINE,
  until,
} from './lumen-help.ts';

const noWindows = { skip: process.platform === 'win32' };
const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 300_000,
};

const pidIn = (folder: string): number =>
  JSON.parse(readFileSync(join(folder, 'data/lumen.pid'), 'utf8')).pid;

/** A test that fails must end its engine too, or the run would not finish. */
async function anEngine(
  t: test.TestContext,
  options: Omit<EngineOptions, 'keychain' | 'offline'>
) {
  const engine = await startEngine({
    ...options,
    keychain: false,
    offline: true,
  });
  t.after(() => engine.stop());
  return engine;
}

async function ask(
  { origin, secret }: Session,
  path: string,
  body?: object
): Promise<{ status: number; value: any }> {
  const response = await fetch(`${origin}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-lumen-token': secret, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: response.status, value: await response.json() };
}

test('stopping ends the engine and what it started', noWindows, async (t) => {
  const folder = aFolder(t);
  const engine = await anEngine(t, {
    folder,
    program: aProgram(t),
  });
  const session = await engine.ready;
  assert.equal(session.version, '0.0.1');
  const { value } = await ask(session, 'meta');
  const pid = pidIn(folder);
  assert.ok(isRunning(pid) && isRunning(value.helper));
  await engine.stop();
  assert.equal(isRunning(pid), false);
  assert.ok(await until(() => !isRunning(value.helper)));
});

/** Its engine does not end when it is asked to. */
const aStubbornProgram = (t: test.TestContext) =>
  aProgram(
    t,
    readFileSync(join(dirname(aProgram(t)), 'stand-in.cjs'), 'utf8').replace(
      'process.env.STUBBORN',
      'true'
    )
  );

test('an engine that will not stop is ended by force', noWindows, async (t) => {
  const folder = aFolder(t);
  const program = aStubbornProgram(t);
  const engine = await anEngine(t, { folder, program });
  await engine.ready;
  const pid = pidIn(folder);
  const before = Date.now();
  await engine.stop();
  assert.equal(isRunning(pid), false);
  const took = Date.now() - before;
  assert.ok(took >= 2_000 && took < 5_000, `${took} ms`);
});

test('no folder of the engine may be a link', noWindows, async (t) => {
  const program = aProgram(t);
  for (const name of ['', 'data', 'tmp']) {
    const elsewhere = aFolder(t);
    chmodSync(elsewhere, 0o755);
    const folder = join(aFolder(t), 'Lumen');
    if (name) mkdirSync(folder);
    symlinkSync(elsewhere, join(folder, name));
    await assert.rejects(anEngine(t, { folder, program }), {
      why: 'folder-is-a-link',
    });
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.equal(statSync(elsewhere).mode & 0o777, 0o755);
  }
  // A folder for one time is removed first, and only from the own place.
  const elsewhere = aFolder(t);
  mkdirSync(join(elsewhere, 'samples-only/data'), { recursive: true });
  const around = join(aFolder(t), 'Lumen');
  symlinkSync(elsewhere, around);
  const folder = join(around, 'samples-only');
  await assert.rejects(throwAway(folder, program), { why: 'folder-is-a-link' });
  const passing = { folder, program, passing: true };
  await assert.rejects(anEngine(t, passing), { why: 'folder-is-a-link' });
  assert.deepEqual(readdirSync(join(elsewhere, 'samples-only')), ['data']);
});

/** Only ever the number of one other process: 0 and 1 mean something else. */
function parentOf(pid: number): number {
  assert.ok(Number.isSafeInteger(pid) && pid > 1, `no process: ${pid}`);
  const parent = Number(
    execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], {
      encoding: 'utf8',
    })
  );
  assert.ok(Number.isSafeInteger(parent) && parent > 1, `parent: ${parent}`);
  return parent;
}

async function anApp(folder: string, program: string) {
  const app = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('./lumen-dies.ts', import.meta.url)),
      folder,
      program,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const [said] = await once(app.stdout, 'data');
  assert.equal(String(said).trim(), 'ready');
  const pid = pidIn(folder);
  assert.ok(isRunning(pid));
  return { app, pid };
}

/** `kill -9` gives the app no chance to do anything. */
async function killTheApp(t: test.TestContext, program: string) {
  const { app, pid } = await anApp(aFolder(t), program);
  app.kill('SIGKILL');
  assert.ok(await until(() => !isRunning(pid)), 'the engine outlived the app');
}

test('the engine goes when the app is killed', noWindows, (t) =>
  killTheApp(t, aProgram(t))
);

test('a stuck engine goes too when the app is killed', noWindows, (t) =>
  killTheApp(t, aStubbornProgram(t))
);

test('the app hears when the engine crashes', noWindows, async (t) => {
  const folder = aFolder(t);
  const engine = await anEngine(t, {
    folder,
    program: aProgram(t),
  });
  await engine.ready;
  process.kill(pidIn(folder), 'SIGKILL');
  await engine.gone;
});

test('an engine that cannot start is an error', noWindows, async (t) => {
  const answering = (answer: string) => `
    const { writeFileSync } = require('node:fs');
    const home = process.env.LUMEN_HOME, port = Number(process.argv[4]);
    const isKnown = (q) => q.headers['x-lumen-token'] === 'a'.repeat(43);
    require('node:http').createServer((q, r) => { ${answer} }).listen(port, '127.0.0.1', () => {
      writeFileSync(home + '/session-token', 'a'.repeat(43));
      writeFileSync(home + '/lumen.pid', JSON.stringify({ pid: process.pid, port, open: false }));
    });`;
  for (const [code, why] of [
    ['process.exit(3);', /./],
    // It answers everybody, so it is not Lumen or not safe.
    [answering('r.end(JSON.stringify({ dataDir: home }));'), /without its/],
    [
      answering(
        "r.statusCode = isKnown(q) ? 200 : 401; r.end(JSON.stringify({ dataDir: '/' }));"
      ),
      /another folder/,
    ],
    ...['', ', version: 7', ", version: '<b>0.7.0</b>'"].map(
      (named) =>
        [
          answering(
            `r.statusCode = isKnown(q) ? 200 : 401; r.end(JSON.stringify({ dataDir: home${named} }));`
          ),
          /no version/,
        ] as const
    ),
  ] as const) {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t, code),
    });
    await assert.rejects(engine.ready, { message: why });
    await engine.gone;
  }
  const missing = await anEngine(t, {
    folder: aFolder(t),
    program: join(aFolder(t), 'lumen'),
  });
  await assert.rejects(missing.ready);
});

test('an engine that refuses its data says so', noWindows, async (t) => {
  const early = (number: number) => `process.exit(${number});`;
  // It has said its own number by then, and the app is waiting for its note.
  const late = (number: number) =>
    `setTimeout(() => process.exit(${number}), 400);`;
  for (const [engineCode, why] of [
    [early(74), 'data-missing-or-damaged'],
    [late(74), 'data-missing-or-damaged'],
    [early(1), null],
    [late(73), null],
  ] as const) {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t, engineCode),
    });
    const error = await engine.ready.then(
      () => assert.fail('it started'),
      (reason: unknown) => reason
    );
    assert.equal(error instanceof EngineRefused ? error.why : null, why);
    await engine.gone;
  }
});

test('the engine gets our folder and nothing it need not know', () => {
  const given = {
    HOME: '/Users/anna',
    LUMEN_HOME: '/Users/anna/.lumen',
    LUMEN_KEYCHAIN: 'on',
    NODE_OPTIONS: '--inspect',
    ELECTRON_RUN_AS_NODE: '1',
    DYLD_INSERT_LIBRARIES: '/tmp/x',
    LD_PRELOAD: '/tmp/x',
    OPENAI_API_KEY: 'x',
    PATH: '/tmp/evil',
  };
  const folder = '/data/Lumen';
  for (const keychain of [true, false]) {
    // Said either way, before the first line of the engine runs.
    for (const offline of [true, false]) {
      const { LUMEN_OFFLINE } = surroundings(
        { folder, keychain, offline },
        { ...given, LUMEN_OFFLINE: offline ? '0' : '1' }
      );
      assert.equal(LUMEN_OFFLINE, offline ? '1' : '0');
    }
    const env = surroundings({ folder, keychain, offline: true }, given);
    assert.equal(env.LUMEN_HOME, join(folder, 'data'));
    // On a Mac the engine's guardian is told in another way, and says it.
    if (process.platform === 'darwin')
      assert.deepEqual(Object.keys(env).sort(), [
        'HOME',
        'LUMEN_HOME',
        'LUMEN_OFFLINE',
        'TMPDIR',
      ]);
    else assert.equal(env.LUMEN_KEYCHAIN, keychain ? undefined : 'off');
    assert.doesNotMatch(env.PATH ?? '', /evil/);
    assert.doesNotMatch(
      Object.keys(env).join(' '),
      /NODE_|ELECTRON|DYLD|LD_|API_KEY/
    );
    if (process.platform !== 'win32')
      assert.equal(env.HOME, keychain ? given.HOME : folder);
  }
});

test('names that change a program or open an account are left out', () => {
  for (const name of [
    ...['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'BUN_BE_BUN', 'LUMEN_HOME'],
    ...['node_options', 'Lumen_Home', 'OPENAI_API_KEY', 'GITHUB_TOKEN'],
    ...['CLIENT_SECRET', 'DB_PASSWORD', 'api_key'],
  ])
    assert.equal(isLeftOut(name), true, name);
  for (const name of [
    ...['PATH', 'SystemRoot', 'ProgramFiles(x86)', 'PSModulePath', 'TEMP'],
    ...['MY_NODE_OPTIONS', 'BUNDLE', 'KEY', 'KEY_FILE', 'TOKEN_NAME'],
  ])
    assert.equal(isLeftOut(name), false, name);
});

test(
  'the first program does not make the engine run files',
  noWindows,
  async (t) => {
    const engine = await anEngine(t, {
      folder: aFolder(t),
      program: aProgram(t),
    });
    const { value } = await ask(await engine.ready, 'meta');
    assert.equal(value.env.BUN_BE_BUN, undefined);
    assert.equal(value.env.LUMEN_KEYCHAIN, 'off');
    assert.equal(value.env.LUMEN_OFFLINE, '1');
    await engine.stop();
  }
);

test('samples come with the app, once', noWindows, async (t) => {
  const folder = aFolder(t);
  const program = aProgram(t);
  const samples = join(dirname(program), 'samples');
  const name = `${'a'.repeat(64)}.zip`;
  mkdirSync(samples);
  for (const file of [name, 'readme.txt'])
    writeFileSync(join(samples, file), 'made up');
  const there = join(folder, 'data/sample-packs');
  const run = async () => {
    const engine = await anEngine(t, { folder, program });
    await engine.ready;
    await engine.stop();
  };
  await run();
  assert.deepEqual(readdirSync(there), [name]);
  // Somebody removed it, so it stays away.
  rmSync(join(there, name));
  await run();
  assert.deepEqual(readdirSync(there), []);
});

test('the port stays, unless another program has it', async (t) => {
  const folder = aFolder(t);
  const port = await ownPort(folder);
  assert.ok(port >= 49_152);
  assert.equal(await ownPort(folder), port);
  const other = createServer().listen(port, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const next = await ownPort(folder);
  assert.notEqual(next, port);
  assert.equal(await ownPort(folder), next);
  // A port that somebody wrote there is not taken as it is.
  writeFileSync(join(folder, 'port'), '4747');
  assert.notEqual(await ownPort(folder), 4747);
  assert.equal(existsSync(join(folder, 'port.new')), false);
});

test('the port is written into its own file only', noWindows, async (t) => {
  const folder = aFolder(t);
  const elsewhere = join(aFolder(t), 'made-up.txt');
  writeFileSync(elsewhere, 'made up');
  for (const name of ['port', 'port.new'])
    symlinkSync(elsewhere, join(folder, name));
  const port = await ownPort(folder);
  assert.equal(readFileSync(elsewhere, 'utf8'), 'made up');
  assert.equal(await ownPort(folder), port);
});

test(
  'real engine: a record survives, and nothing stays behind',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const digest = () =>
      createHash('sha256').update(readFileSync(program)).digest('hex');
    const before = digest();
    const folder = aFolder(t);
    const start = () => anEngine(t, { folder, program });

    const first = await start();
    const session = await first.ready;
    assert.match(session.version, /^\d+\.\d+\.\d+/);
    const made = await ask(session, 'collections', {
      name: 'Made up',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    assert.ok(made.value.id, JSON.stringify(made));
    const record = await ask(session, `collections/${made.value.id}/records`, {
      data: { title: 'Buy rice' },
    });
    assert.ok(record.value.id, JSON.stringify(record));
    // The engine cannot replace itself inside our app.
    for (const [path, body] of [
      ['update/status', undefined],
      ['update/run', {}],
    ] as const)
      assert.equal((await ask(session, path, body)).status, 404, path);
    // Without the secret, or from a page elsewhere, there is no answer.
    const { origin, secret } = session;
    for (const headers of [
      {},
      { 'x-lumen-token': 'b'.repeat(43) },
      { 'x-lumen-token': secret, origin: 'https://tuturuuu.com' },
    ] as Record<string, string>[])
      assert.ok(
        [401, 403].includes(
          (await fetch(`${origin}/api/meta`, { headers })).status
        )
      );
    // A name that leads to this computer brings its own name along.
    const answerTo = (path: string, headers: Record<string, string>) =>
      new Promise((resolve, reject) =>
        get(origin + path, { headers, timeout: 5_000 })
          .on('response', (response) => {
            response.resume();
            resolve(response.statusCode);
          })
          .on('upgrade', (response, socket) => {
            socket.destroy();
            resolve(response.statusCode);
          })
          .on('timeout', () => reject(new Error(`no answer: ${path}`)))
          .on('error', reject)
      );
    const { host, port } = new URL(origin);
    const known = { host, 'x-lumen-token': secret };
    const foreign = { ...known, host: `example.com:${port}` };
    assert.equal(await answerTo('/api/meta', known), 200);
    assert.equal(await answerTo('/api/meta', foreign), 403);
    // The opening message of a socket gets the same answers, and no socket.
    const opening = {
      host,
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': randomBytes(16).toString('base64'),
    };
    const own = await answerTo('/api/meta', { ...opening, ...known });
    assert.equal(own, 200);
    for (const path of ['/', '/api/meta', '/api/collections'])
      for (const from of ['https://tuturuuu.com', 'null'])
        for (const headers of [opening, { ...opening, ...known }])
          assert.equal(
            await answerTo(path, { ...headers, origin: from }),
            403,
            `${path} from ${from}`
          );
    assert.equal(statSync(join(folder, 'data')).mode & 0o077, 0);
    const pid = pidIn(folder);
    assert.ok(isRunning(pid));
    await first.stop();
    assert.equal(isRunning(pid), false);
    assert.equal(existsSync(join(folder, 'data/lumen.pid')), false);

    const second = await start();
    const again = await second.ready;
    assert.equal(again.origin, session.origin);
    assert.notEqual(again.secret, session.secret);
    const { value } = await ask(again, `collections/${made.value.id}/records`);
    assert.deepEqual(
      value.records.map(({ data }: { data: object }) => data),
      [{ title: 'Buy rice' }]
    );
    // The log must not hold the way in.
    assert.doesNotMatch(
      readFileSync(join(folder, 'engine.log'), 'utf8'),
      /token=/
    );
    await second.stop();
    assert.equal(digest(), before);
  }
);

test('real engine: it goes when the app is killed', withReal, (t) =>
  killTheApp(t, REAL_ENGINE ?? '')
);

test(
  'real engine: it goes when its guardian is killed',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    const first = await anEngine(t, { folder, program });
    await first.ready;
    const left = pidIn(folder);
    process.kill(parentOf(left), 'SIGKILL');
    await first.gone;
    assert.ok(await until(() => !isRunning(left)));

    // Also while the engine is starting and has written no note yet.
    const early = aFolder(t);
    const second = await anEngine(t, {
      folder: early,
      program,
    });
    // Both by what they run, or null. A list that was cut short, or a number
    // that is not one of ours, must never lead to a signal.
    const started = () => {
      const { error, status, stdout } = spawnSync(
        '/bin/ps',
        ['-axww', '-o', 'pid=,ppid=,args='],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
      );
      if (error) throw error;
      assert.equal(status, 0);
      const port = readFileSync(join(early, 'port'), 'utf8');
      const lines = stdout.split('\n').map((line) => line.trim());
      const [own, ...others] = lines.filter((line) =>
        line.includes(`${program} start --port ${port} `)
      );
      if (!own || others.length > 0) return null;
      const [pid = 0, guardian = 0] = own.split(/ +/).map(Number);
      if (![pid, guardian].every((it) => Number.isSafeInteger(it) && it > 1))
        return null;
      const isOurs = lines.some(
        (line) =>
          line.startsWith(`${guardian} `) &&
          line.includes(`${program} desktop-guardian ${port} `)
      );
      return isOurs ? { pid, guardian } : null;
    };
    let seen: ReturnType<typeof started> = null;
    assert.ok(
      await until(() => {
        seen = started();
        return seen !== null;
      })
    );
    // The guardian tells the app the number right after that.
    await sleep(100);
    const now = started();
    assert.ok(now, 'the engine or its guardian is no longer there');
    assert.deepEqual(now, seen);
    const { pid, guardian } = now;
    process.kill(guardian, 'SIGKILL');
    await second.gone;
    await second.ready.catch(() => {});
    assert.ok(await until(() => !isRunning(pid)));
  }
);

test(
  'real engine: one that outlived the app and its guardian goes at the next start',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    const { app, pid: left } = await anApp(folder, program);
    // An app that stands still can't notice that the guardian is gone.
    app.kill('SIGSTOP');
    process.kill(parentOf(left), 'SIGKILL');
    app.kill('SIGKILL');
    await once(app, 'exit');
    assert.ok(isRunning(left));
    const second = await anEngine(t, { folder, program });
    await second.ready;
    assert.equal(isRunning(left), false);
    assert.notEqual(pidIn(folder), left);
    await second.stop();
  }
);

test(
  'real engine: a signal opens no port for a debugger',
  withReal,
  async (t) => {
    const folder = aFolder(t);
    const program = REAL_ENGINE ?? '';
    const engine = await anEngine(t, { folder, program });
    await engine.ready;
    const pid = pidIn(folder);
    const parent = parentOf(pid);
    const ports = () =>
      spawnSync(
        '/usr/sbin/lsof',
        ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-Fn', '-p', `${pid},${parent}`],
        { encoding: 'utf8' }
      )
        .stdout.split('\n')
        .filter((line) => line.startsWith('n'));
    const own = `n127.0.0.1:${readFileSync(join(folder, 'port'), 'utf8')}`;
    assert.deepEqual(ports(), [own]);
    for (const target of [pid, parent]) {
      if (isRunning(target)) process.kill(target, 'SIGUSR1');
      await sleep(2_000);
      // Ending is fine. A second port is not.
      assert.deepEqual(
        ports().filter((port) => port !== own),
        []
      );
    }
    await engine.stop();
    assert.equal(isRunning(pid), false);
  }
);

test(
  'real engine: damaged or missing main data is neither changed nor replaced',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const folder = aFolder(t);
    const data = join(folder, 'data');
    const first = await anEngine(t, { folder, program });
    await first.ready;
    await first.stop();
    const file = join(data, 'lumen.db');
    const whole = readFileSync(file);
    assert.ok(whole.length > 0);
    const all = () =>
      (readdirSync(data, { recursive: true }) as string[])
        .filter((name) => statSync(join(data, name)).isFile())
        .sort()
        .map((name) => [
          name,
          createHash('sha256')
            .update(readFileSync(join(data, name)))
            .digest('hex'),
        ]);
    const refuses = async (what: string) => {
      const before = all();
      for (const time of ['first', 'again']) {
        const error = await startEngine({
          folder,
          program,
          keychain: false,
          offline: true,
        })
          .then((engine) => engine.ready)
          .then(
            () => assert.fail(`${what}: it started`),
            (reason: unknown) => reason
          );
        assert.ok(error instanceof EngineRefused, `${what}: ${error}`);
        assert.deepEqual(all(), before, `${what}, ${time}`);
      }
    };
    writeFileSync(file, Buffer.alloc(whole.length, 7));
    await refuses('damaged');
    rmSync(file);
    await refuses('missing');

    // Put back, everything opens as before.
    writeFileSync(file, whole);
    const again = await anEngine(t, { folder, program });
    await again.ready;
  }
);

test(
  'real engine: a part of a copy without a note of ours stays as it was',
  withReal,
  async (t) => {
    const program = REAL_ENGINE ?? '';
    const made = aFolder(t);
    const first = await anEngine(t, { folder: made, program });
    await first.ready;
    await first.stop();
    const whole = readFileSync(join(made, 'data/lumen.db'));
    // The main file is missing, and nothing says that there ever was one.
    for (const left of ['lumen.db-wal', 'projects/one/lumen.db']) {
      const folder = aFolder(t);
      const data = join(folder, 'data');
      mkdirSync(dirname(join(data, left)), { recursive: true });
      writeFileSync(join(data, left), whole);
      for (const time of ['first', 'again']) {
        const why = `${left}, ${time}`;
        const engine = await anEngine(t, { folder, program });
        await assert.rejects(engine.ready, EngineRefused, why);
        const files = (
          readdirSync(data, { recursive: true }) as string[]
        ).filter(
          (name) =>
            statSync(join(data, name)).isFile() &&
            // The engine's own, taken before it looks at anything.
            !name.startsWith('lumen.instance.lock')
        );
        assert.deepEqual(files, [left], why);
        assert.ok(readFileSync(join(data, left)).equals(whole), why);
        assert.equal(existsSync(join(folder, 'kept-data')), false, why);
      }
    }
  }
);

/**
 * Looks like an engine of this program that works in this folder: started the
 * same way, with the folder's database open and its note written.
 */
async function aLookAlike(
  t: test.TestContext,
  program: string,
  folder: string,
  isAlone = true
) {
  const home = join(folder, 'data');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'lumen.db'), `made up for ${folder}`);
  writeFileSync(
    join(folder, 'start'),
    "require('node:fs').openSync('data/lumen.db', 'r');\n" +
      "require('node:fs').writeFileSync('open', '');\n" +
      'setInterval(() => {}, 1_000);'
  );
  const made = spawn(process.execPath, ['start', '--port', '50000'], {
    argv0: program,
    cwd: folder,
    detached: isAlone,
    stdio: 'ignore',
  });
  t.after(() => made.kill('SIGKILL'));
  const pid = made.pid ?? 0;
  assert.ok(pid > 1);
  assert.ok(await until(() => existsSync(join(folder, 'open'))));
  const { stdout } = spawnSync(
    '/bin/ps',
    ['-ww', '-o', 'lstart=', '-o', 'args=', '-p', `${pid}`],
    { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } }
  );
  assert.ok(stdout.includes(`${program} start --port `));
  const since = stdout.split(program)[0]?.trim();
  const startedAt = new Date(`${since} UTC`).toISOString();
  const note = (value: object) =>
    writeFileSync(join(home, 'lumen.pid'), JSON.stringify(value));
  note({ pid, startedAt });
  return { home, pid, startedAt, note };
}

/** Every file of the data with what is in it. */
const dataIn = (home: string) =>
  readdirSync(home)
    .sort()
    .map((name) => [name, readFileSync(join(home, name), 'utf8')]);

test(
  'only the engine that wrote the note of this folder is ended',
  noWindows,
  async (t) => {
    const folder = aFolder(t);
    const program = join(folder, 'lumen');
    const { home, pid, startedAt, note } = await aLookAlike(t, program, folder);
    // An old note, whose number another engine has by now.
    note({ pid, startedAt: '2026-01-01T00:00:00.000Z' });
    await endLeftOver(home, program);
    await sleep(200);
    assert.ok(isRunning(pid));
    // Nobody can tell whose it is, so nothing is ended and nothing starts.
    note({ pid });
    await assert.rejects(endLeftOver(home, program), /whose engine/);
    await assert.rejects(
      startEngine({ folder, program, keychain: false, offline: true }),
      /whose engine/
    );
    assert.ok(isRunning(pid));
    // Another program under the number of the note stays as well.
    note({ pid: process.pid, startedAt });
    await endLeftOver(home, program);
    // This one wrote the note itself. It's a child of this test, so its number
    // stays taken until the test has heard of its end.
    note({ pid, startedAt });
    await endLeftOver(home, program);
    assert.ok(await until(() => !isRunning(pid)));
  }
);

test(
  "a copy of another folder's note never ends that folder's engine",
  noWindows,
  async (t) => {
    const other = aFolder(t);
    const program = join(other, 'lumen');
    const live = await aLookAlike(t, program, other);
    const folder = aFolder(t);
    const home = join(folder, 'data');
    mkdirSync(home);
    for (const name of ['lumen.db', 'lumen.pid'])
      copyFileSync(join(live.home, name), join(home, name));
    const before = dataIn(home);
    await assert.rejects(
      startEngine({ folder, program, keychain: false, offline: true }),
      /whose engine/
    );
    await assert.rejects(throwAway(folder, program), /whose engine/);
    // Nor by a link to the other one's data, its note or its database.
    for (const name of ['lumen.db', 'lumen.pid']) {
      rmSync(join(home, name));
      symlinkSync(join(live.home, name), join(home, name));
      await assert.rejects(throwAway(folder, program));
      rmSync(join(home, name));
      copyFileSync(join(live.home, name), join(home, name));
    }
    assert.deepEqual(dataIn(home), before);
    rmSync(home, { recursive: true });
    symlinkSync(live.home, home);
    await assert.rejects(throwAway(folder, program), {
      why: 'folder-is-a-link',
    });
    assert.ok(isRunning(live.pid));
    assert.ok(existsSync(join(live.home, 'lumen.db')));
  }
);

test(
  'while a left-over engine does not end, nothing starts and nothing goes',
  noWindows,
  async (t) => {
    const folder = aFolder(t);
    const program = join(folder, 'lumen');
    // It has no group of its own, so the signal reaches nobody.
    const { home, pid } = await aLookAlike(t, program, folder, false);
    const before = dataIn(home);
    await assert.rejects(
      startEngine({ folder, program, keychain: false, offline: true }),
      /did not end/
    );
    await assert.rejects(throwAway(folder, program), /did not end/);
    assert.ok(isRunning(pid));
    assert.deepEqual(dataIn(home), before);
    assert.equal(existsSync(join(folder, 'port')), false);
  }
);

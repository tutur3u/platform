import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { spawnGuardian } from '../src/main/engine/verified-launch.ts';
import {
  hasKeychain,
  namedIn,
} from '../src/main/key-window/default-keychain.ts';
import { startEngine } from '../src/main/lumen/engine.ts';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

const onMac = { skip: process.platform !== 'darwin' };
const withReal = {
  skip:
    process.platform === 'darwin' && REAL_ENGINE
      ? false
      : 'LUMEN_ENGINE names no program for this Mac',
  timeout: 120_000,
};
/** Opens nothing anywhere. */
const INVENTED = 'sk-an-invented-key-that-opens-nothing-0123';
const approval = {
  refused() {},
  async check() {},
  current: () => true,
};

test(
  'the checked engine knows the home of the person from its first moment, and nothing else of theirs',
  onMac,
  async (t) => {
    const folder = aFolder(t);
    const program = join(folder, 'lumen');
    writeFileSync(program, '#!/bin/sh\necho "$*"\npwd\n/usr/bin/env\n');
    chmodSync(program, 0o700);
    const given = {
      ...{ HOME: '/Users/anna', TMPDIR: '/Users/anna/tmp', PATH: '/tmp/evil' },
      ...{ LUMEN_HOME: '/Users/anna/data', OPENAI_API_KEY: 'x', SHELL: '/x' },
      ...{ NODE_OPTIONS: '--inspect', DYLD_LIBRARY_PATH: '/tmp/evil' },
    };
    const options = { folder, program, keychain: true, offline: true };
    const { guardian, scratch } = spawnGuardian(
      { ...options, approval },
      given,
      50_000,
      ''
    );
    let out = '';
    for await (const part of guardian.stdout) out += part;
    const [how, where, ...lines] = out.trim().split('\n');
    assert.deepEqual([how, where], ['desktop-verified', '/']);
    // These the shell of the stand-in adds itself.
    const own = /^(?:PWD|SHLVL|_|OLDPWD|__CF_USER_TEXT_ENCODING)=/;
    assert.deepEqual(lines.filter((line) => !own.test(line)).sort(), [
      'HOME=/Users/anna',
      'LUMEN_OFFLINE=1',
      'PATH=/usr/bin:/bin:/usr/sbin:/sbin',
      `TMPDIR=${scratch}`,
    ]);
    assert.match(scratch ?? '', /^\/private\/tmp\/desktop-engine-/);
  }
);

const hasBun = spawnSync('bun', ['--version']).status === 0;
/** The engine's own rules for folders, in the runtime that it is built with. */
const FOLDERS = `
const { checkPlace, written } = await import(process.argv[1]);
process.env.HOME = process.argv[2];
const refused = await checkPlace(process.env.HOME, '/nowhere').then(() => '', ({ code }) => code);
console.log(JSON.stringify([refused, written('~/Notes')]));`;

test(
  'a home folder is refused as a whole and "~" means it, but only if it was known from the start',
  { skip: hasBun && process.platform === 'darwin' ? false : 'needs bun' },
  (t) => {
    const home = aFolder(t);
    const source = new URL(
      '../../../lumen/app/src/mind/large-folders.ts',
      import.meta.url
    );
    const from = (HOME: string) => {
      const args = ['-e', FOLDERS, source.pathname, home];
      const env = { HOME, PATH: process.env.PATH };
      const run = spawnSync('bun', args, { encoding: 'utf8', env });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout);
    };
    assert.deepEqual(from(home), ['mind_folder_wide', join(home, 'Notes')]);
    // This is why the home of the person is not given later.
    const empty = aFolder(t);
    assert.deepEqual(from(empty), ['', join(empty, 'Notes')]);
  }
);

const security = (home: string, ...args: string[]) =>
  execFileSync('/usr/bin/security', args, {
    encoding: 'utf8',
    env: { HOME: home },
    stdio: ['ignore', 'pipe', 'ignore'],
  });

/** A home folder with a keychain of its own. The person's is never used. */
function aHome(t: TestContext) {
  const home = aFolder(t);
  const keychain = join(home, 'Library/Keychains/login.keychain-db');
  mkdirSync(dirname(keychain), { recursive: true });
  security(home, 'create-keychain', '-p', 'made-up', keychain);
  // It would lock itself after a few minutes.
  security(home, 'set-keychain-settings', keychain);
  return { home, keychain };
}

test('only a keychain that macOS names and that is there counts', async (t) => {
  assert.equal(
    namedIn('    "/Users/anna/a b.keychain-db"\n'),
    '/Users/anna/a b.keychain-db'
  );
  for (const no of ['', 'security: SecKeychainCopyDefault: none', '""', '"x"'])
    assert.equal(namedIn(no), null);
  assert.equal(await hasKeychain('/nowhere', 'linux'), true);
  if (process.platform !== 'darwin') return;
  const empty = aFolder(t);
  assert.equal(await hasKeychain(empty), false);
  assert.equal(await hasKeychain(''), false);
  // Asking made nothing.
  assert.equal(existsSync(join(empty, 'Library')), false);
  const { home, keychain } = aHome(t);
  assert.equal(await hasKeychain(home), true);
  renameSync(keychain, `${keychain}.away`);
  assert.equal(await hasKeychain(home), false);
  assert.equal(existsSync(keychain), false);
});

/** What a runtime, a package manager or a shell may look for in a home folder. */
const CODE = `require('node:fs').appendFileSync(__RAN__, 'js')`;
const PRELOAD = 'preload = ["__HOME__/planted.js"]';
const VARIABLES =
  'BUN_OPTIONS=--preload=__HOME__/planted.js\nNODE_OPTIONS=--require=__HOME__/planted.js\nLUMEN_KEYCHAIN=off\n';
const SHELL = 'echo sh >> __RAN__\n';
const PLANTED = {
  ...{ 'planted.js': CODE, 'index.js': CODE, 'index.ts': CODE },
  ...{ 'node_modules/planted/index.js': CODE, '.node_modules/fs.js': CODE },
  ...{ '.node_libraries/fs.js': CODE, '.bun/plugins/planted.js': CODE },
  ...{
    '.bunfig.toml': `${PRELOAD}\n[run]\n${PRELOAD}`,
    'bunfig.toml': PRELOAD,
  },
  ...{ '.config/.bunfig.toml': PRELOAD, '.config/bun/bunfig.toml': PRELOAD },
  ...{
    '.env': VARIABLES,
    '.env.local': VARIABLES,
    '.env.production': VARIABLES,
  },
  '.npmrc': 'node-options=--require=__HOME__/planted.js\n',
  ...{ '.profile': SHELL, '.bashrc': SHELL, '.bash_profile': SHELL },
  ...{ '.zshenv': SHELL, '.zshrc': SHELL, '.zprofile': SHELL },
  'package.json':
    '{"main":"planted.js","scripts":{"preinstall":"sh .profile"}}',
  'tsconfig.json': '{"compilerOptions":{"paths":{"*":["./planted.js"]}}}',
  // macOS once looked here for a library that it found nowhere else.
  ...{ 'lib/libsqlite3.dylib': 'x', 'lib/libSystem.B.dylib': 'x' },
  ...{ 'Library/Frameworks/Security.framework/Security': 'x' },
} satisfies Record<string, string>;

/**
 * The real engine, where no request leaves this Mac and where reading one of
 * the planted files ends a process at once.
 */
function guarded(t: TestContext, home: string) {
  const ran = join(home, 'ran');
  const rules = [
    '(version 1)(allow default)',
    // Without this, a process in here can't ask who it is.
    '(allow process-exec (literal "/bin/ps") (with no-sandbox))',
    '(deny network-outbound (remote ip "*:*"))',
    '(allow network-outbound (remote ip "localhost:*"))',
  ];
  for (const [name, text] of Object.entries(PLANTED)) {
    const path = join(home, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      text.replaceAll('__HOME__', home).replaceAll('__RAN__', `'${ran}'`)
    );
    rules.push(
      `(deny file-read-data (literal "${path}") (with send-signal SIGKILL))`
    );
  }
  const folder = aFolder(t);
  const guard = join(folder, 'guard.sb');
  writeFileSync(guard, rules.join('\n'));
  const inside = ['/usr/bin/sandbox-exec', '-f', guard] as const;
  const program = join(folder, 'lumen');
  const words = inside.map((word) => `'${word}'`).join(' ');
  writeFileSync(program, `#!/bin/sh\nexec ${words} '${REAL_ENGINE}' "$@"\n`);
  chmodSync(program, 0o700);
  const run = (file: string, args: string[], input = '') =>
    spawnSync(inside[0], [...inside.slice(1), file, ...args], {
      ...{ cwd: '/', encoding: 'utf8', input, timeout: 30_000 },
      env: {
        ...{ HOME: home, TMPDIR: folder, LUMEN_OFFLINE: '1' },
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      },
    });
  // Otherwise this would prove nothing.
  assert.equal(run('/bin/cat', [join(home, '.bunfig.toml')]).signal, 'SIGKILL');
  return { program, ran, run };
}

async function open(
  t: TestContext,
  given: { folder: string; program: string; home: string; isChecked: boolean }
) {
  const { folder, program, home, isChecked } = given;
  const before = process.env.HOME;
  process.env.HOME = home;
  const engine = await startEngine({
    ...{ folder, program, keychain: true, offline: false },
    ...(isChecked && { approval }),
  }).finally(() => {
    process.env.HOME = before;
  });
  t.after(() => engine.stop());
  const session = await engine.ready;
  const ask = async (method: string, path: string, body?: object) => {
    const answer = await fetch(session.origin + path, {
      method,
      headers: {
        'x-lumen-token': session.secret,
        ...(body && { 'content-type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(40_000),
    });
    return (await answer.json()) as any;
  };
  await ask('PUT', '/api/desktop/offline', { offline: false, turn: 1 });
  const model = { provider: 'openai', model: 'made-up' };
  return {
    ask,
    stop: () => engine.stop(),
    /** The engine reads the key, and then fails to reach the service. */
    readsKey: async () =>
      (await ask('POST', '/api/models/test', model)).error as string,
  };
}
const SLOTS = '/api/keys/openai/slots';
const key = (label: string) => ({ label, value: INVENTED });

test(
  'real engine: saved keys are found after an update and a restart, and nothing in the home folder runs',
  withReal,
  async (t) => {
    const { home, keychain } = aHome(t);
    const { program, ran, run } = guarded(t, home);
    const given = { folder: join(home, 'Lumen'), program, home };

    // As every version before the checked start did it.
    const before = await open(t, { ...given, isChecked: false });
    assert.equal(await before.readsKey(), 'key_missing');
    const old = await before.ask('POST', SLOTS, key('Old'));
    assert.match(old.id, /^[0-9a-f]{8}$/);
    const unreachable = await before.readsKey();
    assert.notEqual(unreachable, 'key_missing');
    t.diagnostic(`with a key and no network: ${unreachable}`);
    await before.stop();

    const updated = await open(t, { ...given, isChecked: true });
    assert.equal(await updated.readsKey(), unreachable);
    const made = await updated.ask('POST', SLOTS, key('New'));
    assert.match(made.id, /^[0-9a-f]{8}$/);
    const use = { slot: made.id };
    assert.equal(
      (await updated.ask('PUT', '/api/keys/openai/active', use)).ok,
      true
    );
    // LM Studio's own settings lie in the home folder and name its models.
    const room = async () =>
      (await updated.ask('GET', '/api/local-ai/machine')).modelsFreeBytes;
    assert.ok((await room()).lmstudio > 0);
    mkdirSync(join(home, '.lmstudio'));
    const settings = JSON.stringify({ downloadsFolder: '/dev' });
    writeFileSync(join(home, '.lmstudio/settings.json'), settings);
    // Nothing fits in there, so the engine has read it.
    assert.equal((await room()).lmstudio, 0);
    await updated.stop();

    const again = await open(t, { ...given, isChecked: true });
    assert.equal(await again.readsKey(), unreachable);
    assert.deepEqual(await again.ask('DELETE', `${SLOTS}/${old.id}`), {
      keychainChecked: true,
    });
    const entries = security(home, 'dump-keychain', keychain);
    assert.equal(
      entries.match(/"svce"<blob>="com\.tutur3u\.lumen"/g)?.length,
      1
    );
    assert.match(entries, new RegExp(`openai\\.${made.id}:`));
    await again.stop();

    // The helper processes: one reads a document, one asks macOS to unlock.
    const text = 'A made-up text';
    const parent = String(process.pid);
    const request = ['txt', '20000', '1000000000', parent, text.length];
    const document = run(
      REAL_ENGINE ?? '',
      ['verified-worker'],
      `${JSON.stringify(request)}\n${text}`
    );
    t.diagnostic(
      `document: ${document.status} ${document.stdout.slice(0, 80)}`
    );
    assert.equal(document.signal, null);
    const unlock = run(REAL_ENGINE ?? '', ['verified-worker'], 'unlock\n');
    assert.deepEqual([unlock.signal, unlock.status], [null, 0]);
    assert.equal(existsSync(ran), false);
  }
);

test(
  'real engine: a locked or missing keychain costs no key',
  // With a screen, macOS would ask somebody to unlock it.
  process.env.SSH_CONNECTION
    ? withReal
    : { skip: 'needs a Mac without a screen' },
  async (t) => {
    const { home, keychain } = aHome(t);
    const { program } = guarded(t, home);
    const given = { folder: join(home, 'Lumen'), program, home };
    const first = await open(t, { ...given, isChecked: true });
    const { id } = await first.ask('POST', SLOTS, key('Only'));
    await first.ask('PUT', '/api/keys/openai/active', { slot: id });
    const found = await first.readsKey();
    await first.stop();

    security(home, 'lock-keychain', keychain);
    const whole = readFileSync(keychain);
    const locked = await open(t, { ...given, isChecked: true });
    const told = await locked.readsKey();
    t.diagnostic(`locked: ${told}`);
    assert.ok(!['key_missing', found].includes(told));
    const refused = await locked.ask('POST', SLOTS, key('Second'));
    t.diagnostic(`locked, a new one: ${refused.error}`);
    assert.ok(refused.error);
    await locked.stop();
    assert.deepEqual(readFileSync(keychain), whole);

    renameSync(keychain, `${keychain}.away`);
    assert.equal(await hasKeychain(home), false);
    const missing = await open(t, { ...given, isChecked: true });
    t.diagnostic(`missing: ${await missing.readsKey()}`);
    await missing.stop();
    assert.equal(existsSync(keychain), false);

    renameSync(`${keychain}.away`, keychain);
    const back = await open(t, { ...given, isChecked: true });
    const { providers } = await back.ask('GET', '/api/keys');
    const openai = providers.find(({ name }: any) => name === 'openai');
    assert.equal(openai.active, id);
    assert.equal(openai.slots.find((one: any) => one.id === id)?.set, true);
    assert.deepEqual(readFileSync(keychain), whole);
  }
);

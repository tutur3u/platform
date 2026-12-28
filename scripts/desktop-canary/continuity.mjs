import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { engineUrl, recipient } from './ci-transport.mjs';

process.umask(0o077);
const E = process.env;
assert.equal(E.GITHUB_ACTIONS, 'true');
assert.equal(E.RUNNER_ENVIRONMENT, 'github-hosted');
// A rehearsal runs from a pull request without secrets or builds. Every other
// mode runs only from a manual dispatch on protected main.
const rehearsal = process.argv[2] === 'rehearse';
assert.equal(
  E.GITHUB_EVENT_NAME,
  rehearsal ? 'pull_request' : 'workflow_dispatch'
);
if (!rehearsal) {
  assert.equal(E.GITHUB_REF, 'refs/heads/main');
  assert.equal(E.GITHUB_REF_PROTECTED, 'true');
}
assert.equal(E.GITHUB_REPOSITORY, 'tutur3u/platform');
assert.equal(process.arch, 'arm64');
assert.equal(process.platform, 'darwin');
const temp = realpathSync(E.RUNNER_TEMP);
const root = join(temp, 'continuity');
const evidence = join(root, 'observations');
const age = join(temp, 'age/age');
const appName = 'Tuturuuu (Canary)';
const profile = join(root, 'profile');
const env = {
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  LANG: 'en_US.UTF-8',
  HOME: profile,
  CFFIXED_USER_HOME: profile,
  TMPDIR: join(root, 'tmp') + '/',
};
const pins = JSON.parse(
  readFileSync(new URL('./continuity-pins.json', import.meta.url), 'utf8')
);
const names = ['old', 'new'];
// Added to the public failure line. Holds tool and keychain call names, counts,
// statuses and file names, never a secret, path or tool output.
let failed = '';
function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    env,
    encoding: 'utf8',
    timeout: 90000,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  });
  if (result.status !== 0)
    failed = ` (${file.split('/').pop()} ${args[0]}: ${result.status})`;
  assert.equal(result.status, 0);
  return result.stdout.trim();
}
async function sum(file) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}
async function prepare() {
  mkdirSync(root);
  for (const dir of [profile, env.TMPDIR]) mkdirSync(dir);
  for (const name of names) {
    const pin = pins[name];
    assert.match(pin.zip, /^[0-9a-f]{64}$/u);
    assert.match(pin.cipher, /^[0-9a-f]{64}$/u);
    const file = join(root, name + '.zip.age');
    const response = await fetch(
      engineUrl(E['CANARY_CHECK_' + name.toUpperCase() + '_URL']),
      { redirect: 'error', signal: AbortSignal.timeout(180000) }
    );
    assert.equal(response.status, 200);
    let bytes = 0;
    await pipeline(
      response.body,
      async function* (stream) {
        for await (const data of stream) {
          bytes += data.length;
          assert.ok(bytes <= 536870912);
          yield data;
        }
      },
      createWriteStream(file, { flags: 'wx', mode: 0o600 })
    );
    assert.equal(await sum(file), pin.cipher);
  }
  for (const name of names) {
    const zip = join(root, name + '.zip');
    run(age, ['-d', '-i', '-', '-o', zip, zip + '.age'], {
      input: E.CANARY_CHECK_AGE_KEY.trim() + '\n',
    });
    assert.equal(await sum(zip), pins[name].zip);
  }
}
function verify(name) {
  const zip = join(root, name + '.zip');
  const dest = join(root, name);
  mkdirSync(dest);
  run('/usr/bin/ditto', ['-x', '-k', zip, dest]);
  const app = join(dest, appName + '.app');
  assert.equal(realpathSync(app), app);
  const cert =
    name === 'old'
      ? 'certificate leaf = H"69ED8D22F5529C638C21B25FD31F111108312AC6"'
      : 'certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  const rule =
    '=anchor apple generic and identifier "com.tuturuuu.desktop.canary" and certificate leaf[subject.OU] = "8H6TTBD6T8" and ' +
    cert;
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', rule, app]);
  assert.equal(
    run('/usr/bin/plutil', [
      '-extract',
      'TuturuuuBuild',
      'raw',
      join(app, 'Contents/Info.plist'),
    ]),
    String(pins[name].build)
  );
  return app;
}
function seal() {
  const pub = recipient(
    readFileSync(new URL('./return.agepub', import.meta.url), 'utf8')
  );
  const files = ['save.events', 'verify.events', 'result'].filter((name) => {
    const s = lstatSync(join(evidence, name), { throwIfNoEntry: false });
    return s?.isFile() && s.nlink === 1 && s.size < 16777216;
  });
  assert.ok(files.length);
  const tar = join(temp, 'observations.tar');
  run('/usr/bin/tar', ['-cf', tar, '-C', evidence, ...files]);
  run(age, ['-r', pub, '-o', join(temp, 'observations.tar.age'), tar]);
}
const chain = join(profile, 'Library/Keychains/continuity.keychain-db');
const service = 'Tuturuuu Canary Safe Storage';
const security = (...args) => run('/usr/bin/security', args);
function selection() {
  for (const op of ['list-keychains', 'default-keychain']) {
    const value = security(op, '-d', 'user');
    const own = value === '"' + chain + '"' || value === chain;
    // Entry count and file name only, both from the throwaway profile.
    if (!own)
      failed = ` (${op}: ${value ? value.split('\n').length : 0} entries, ${value.replaceAll('"', '').split('/').pop()})`;
    assert.ok(own);
  }
}
function setup() {
  mkdirSync(join(profile, 'Library/Keychains'), { recursive: true });
  // `security` saves the search list and default keychain here.
  mkdirSync(join(profile, 'Library/Preferences'), { recursive: true });
  const password = randomBytes(24).toString('hex');
  security('create-keychain', '-p', password, chain);
  for (const op of ['list-keychains', 'default-keychain'])
    security(op, '-d', 'user', '-s', chain);
  selection();
  security('unlock-keychain', '-p', password, chain);
  security('set-keychain-settings', chain);
  // Independent synthetic marker only. No account, token or Safe Storage grant.
  security(
    'add-generic-password',
    '-s',
    'continuity.invalid',
    '-a',
    'sample@example.invalid',
    '-w',
    'invented',
    chain
  );
  const before = spawnSync(
    '/usr/bin/security',
    ['find-generic-password', '-s', service, chain],
    { env, encoding: 'utf8' }
  );
  assert.equal(before.status, 44);
  assert.match(before.stderr, /specified item could not be found/iu);
}
const data = join(
  profile,
  'Library/Application Support/Tuturuuu Canary/This Mac'
);
async function saved() {
  selection();
  security('find-generic-password', '-s', service, chain);
  security(
    'find-generic-password',
    '-s',
    'continuity.invalid',
    '-a',
    'sample@example.invalid',
    chain
  );
  const id = readFileSync(join(data, 'current'), 'utf8').trim();
  assert.match(id, /^[a-f0-9-]{36}$/u);
  const folder = join(data, 'places', id);
  assert.equal(realpathSync(folder), folder);
  for (const name of ['mac.db', 'mac.key']) {
    const s = lstatSync(join(folder, name));
    assert.ok(s.isFile() && s.size > 32);
  }
  return { id, sealed: await sum(join(folder, 'mac.key')) };
}
function quiet() {
  const p = spawnSync(
    '/usr/bin/pgrep',
    ['-x', 'SecurityAgent|authorizationhost|CoreServicesUIAgentPrompt'],
    { env }
  );
  assert.equal(p.status, 1);
}
async function stage(app, mode, marker) {
  selection();
  quiet();
  const program = join(app, 'Contents/MacOS', appName);
  const child = spawn(program, [], { cwd: root, env, stdio: 'ignore' });
  child.unref();
  assert.ok(child.pid);
  const until = Date.now() + 75000;
  const ready = Date.now() + 6000;
  while (Date.now() < ready) {
    quiet();
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
    await delay(250);
  }
  const observer = spawn(
    join(temp, 'observe'),
    [mode, String(child.pid), app, marker, evidence],
    {
      cwd: root,
      stdio: 'ignore',
      env: {
        ...env,
        GITHUB_ACTIONS: 'true',
        RUNNER_ENVIRONMENT: E.RUNNER_ENVIRONMENT,
      },
    }
  );
  assert.ok(observer.pid);
  observer.unref();

  while (observer.exitCode === null && observer.signalCode === null) {
    try {
      assert.ok(Date.now() < until);
      quiet();
    } catch (error) {
      // Stop only the observer. Leave the application and prompt untouched.
      observer.kill();
      throw error;
    }
    await delay(250);
  }
  assert.equal(observer.exitCode, 0);

  while (
    child.exitCode === null &&
    child.signalCode === null &&
    Date.now() < until
  ) {
    quiet();
    await delay(250);
  }
  assert.equal(child.exitCode, 0);
  quiet();
  return saved();
}
async function check() {
  mkdirSync(evidence);
  assert.equal(pins.old.build, 21);
  assert.equal(pins.new.build, 44);
  for (const name of names)
    assert.equal(await sum(join(root, name + '.zip')), pins[name].zip);
  const old = verify('old');
  const next = verify('new');
  setup();
  assert.ok(!existsSync(data));
  const marker = 'Apricot ' + randomBytes(8).toString('hex');
  const first = await stage(old, 'save', marker);
  const second = await stage(next, 'verify', marker);
  assert.deepEqual(second, first);
  writeFileSync(
    join(evidence, 'result'),
    JSON.stringify({
      pins,
      run: E.GITHUB_RUN_ID,
      revision: E.GITHUB_SHA,
      taskRead: true,
      sealedFileUnchanged: true,
    }),
    { flag: 'wx' }
  );
}
async function rehearse() {
  mkdirSync(root);
  for (const dir of [profile, env.TMPDIR, evidence]) mkdirSync(dir);
  // A throwaway identity and invented bytes stand in for the pinned builds.
  run('/usr/bin/tar', [
    '-xzf',
    join(temp, 'age.tar.gz'),
    '-C',
    temp,
    'age/age-keygen',
  ]);
  const identity = run(join(temp, 'age/age-keygen'), []);
  const pub = /public key: (age1[a-z0-9]+)/u.exec(identity)[1];
  const sample = join(root, 'sample');
  writeFileSync(sample, randomBytes(64));
  run(age, ['-r', pub, '-o', sample + '.age', sample]);
  run(age, ['-d', '-i', '-', '-o', sample + '.out', sample + '.age'], {
    input: identity + '\n',
  });
  assert.equal(await sum(sample + '.out'), await sum(sample));
  setup();
  selection();
  quiet();
  // With no app to find, the observer must pass its runner and Accessibility
  // checks and then stop at the app identity.
  const probe = join(root, 'probe');
  mkdirSync(probe);
  spawnSync(
    join(temp, 'observe'),
    [
      'save',
      String(process.pid),
      join(root, appName + '.app'),
      'Apricot 00000000',
      probe,
    ],
    {
      env: {
        ...env,
        GITHUB_ACTIONS: 'true',
        RUNNER_ENVIRONMENT: E.RUNNER_ENVIRONMENT,
      },
      stdio: 'ignore',
      timeout: 90000,
    }
  );
  const events = readFileSync(join(probe, 'save.events'), 'utf8');
  const last = events.trim().split('\n').at(-1).split(' ').slice(2).join(' ');
  failed = ` (observer: ${last})`;
  assert.equal(last, 'STOP app-identity');
  failed = '';
  writeFileSync(join(evidence, 'save.events'), events);
  seal();
  assert.ok(existsSync(join(temp, 'observations.tar.age')));
  console.log('Rehearsal reached the first app start.');
}
try {
  const mode = process.argv[2];
  assert.ok(['prepare', 'check', 'seal', 'rehearse'].includes(mode));
  await { prepare, check, seal, rehearse }[mode]();
} catch (error) {
  const line =
    [...String(error?.stack).matchAll(/continuity\.mjs:(\d+)/gu)]
      .map((match) => match[1])
      .join(' < ') || '?';
  console.error(
    `Continuity check incomplete at line ${line}${failed}. Keep the installed build.`
  );
  process.exitCode = 1;
}

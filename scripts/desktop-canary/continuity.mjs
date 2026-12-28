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
// Only the disposable rehearsal can run outside protected main.
const rehearsal = process.argv[2] === 'rehearse';
if (!rehearsal || E.GITHUB_EVENT_NAME !== 'pull_request') {
  assert.equal(E.GITHUB_EVENT_NAME, 'workflow_dispatch');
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
  if (rehearsal) {
    mkdirSync(evidence);
    writeFileSync(join(evidence, 'started'), 'disposable');
  }
  const identity = rehearsal ? disposableIdentity() : undefined;
  for (const name of names) {
    const pin = pins[name];
    assert.match(pin.zip, /^[0-9a-f]{64}$/u);
    assert.match(pin.cipher, /^[0-9a-f]{64}$/u);
    const file = join(root, name + '.zip.age');
    if (rehearsal) {
      await makeFixture(name, file, identity);
    } else {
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
    }
    assert.equal(await sum(file), pins[name].cipher);
  }
  for (const name of names) {
    const zip = join(root, name + '.zip');
    run(age, ['-d', '-i', '-', '-o', zip, zip + '.age'], {
      input: (rehearsal ? identity : E.CANARY_CHECK_AGE_KEY).trim() + '\n',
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
  const strict = ['--verify', '--deep', '--strict'];
  if (rehearsal) {
    const id = '=identifier "com.tuturuuu.desktop.canary"';
    run('/usr/bin/codesign', [...strict, '-R', id, app]);
    // codesign(1) distinguishes invalid signatures (1), bad arguments
    // (2) and valid signatures that do not meet a requirement (3).
    function refused(args, expected) {
      const result = spawnSync('/usr/bin/codesign', [...strict, ...args], {
        env,
        stdio: 'ignore',
        timeout: 30000,
      });
      assert.equal(result.status, expected);
    }
    refused(['-R', rule, app], 3);
    refused(['-R', '=identifier "invalid.example.other"', app], 3);
    refused(['-R'], 2);
    const damaged = join(root, name + '-damaged.app');
    run('/usr/bin/ditto', [app, damaged]);
    run('/usr/bin/plutil', [
      '-replace',
      'TuturuuuBuild',
      '-string',
      '0',
      join(damaged, 'Contents/Info.plist'),
    ]);
    refused([damaged], 1);
    assert.ok(!existsSync(join(app, 'Contents/Resources/lumen/lumen')));
  } else {
    run('/usr/bin/codesign', [...strict, '-R', rule, app]);
  }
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
  const logs = ['save.events', 'verify.events', 'rollback.events', 'result'];
  if (rehearsal) logs.push('probe.events', 'started');
  const files = logs.filter((name) => {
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
  const child = spawn(program, [], {
    cwd: root,
    env: rehearsal ? { ...env, DISPOSABLE_PLANNER: '1' } : env,
    stdio: 'ignore',
  });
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
  if (!rehearsal) mkdirSync(evidence);
  assert.equal(pins.old.build, rehearsal ? 900001 : 21);
  assert.equal(pins.new.build, rehearsal ? 900002 : 44);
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
  assert.deepEqual(await stage(old, 'rollback', marker), first);
  if (rehearsal) await rehearseIdentity();
  writeFileSync(
    join(evidence, 'result'),
    JSON.stringify({
      rehearsal,
      pins,
      run: E.GITHUB_RUN_ID,
      revision: E.GITHUB_SHA,
      taskRead: true,
      rollbackRead: true,
      sealedFileUnchanged: true,
    }),
    { flag: 'wx' }
  );
}
// Use the same direct launch and isolated profile as the continuity job.
// This disposable AppKit process has no UI actions or planner data.
async function rehearseIdentity() {
  const app = join(root, appName + '.app');
  const contents = join(app, 'Contents');
  const program = join(contents, 'MacOS', appName);
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  writeFileSync(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.tuturuuu.desktop.canary</string>
<key>CFBundleExecutable</key><string>${appName}</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`
  );
  const source = join(root, 'fixture.swift');
  writeFileSync(
    source,
    `import AppKit
let app = NSApplication.shared
_ = app.setActivationPolicy(.regular)
DispatchQueue.main.asyncAfter(deadline: .now() + 15) { app.terminate(nil) }
app.run()
`
  );
  run('/usr/bin/xcrun', ['swiftc', source, '-o', program], {
    env: { ...env, CLANG_MODULE_CACHE_PATH: join(root, 'modules') },
  });
  const child = spawn(program, [], { cwd: root, env, stdio: 'ignore' });
  assert.ok(child.pid);
  const closed = new Promise((resolve) => child.once('exit', resolve));
  await delay(6000);
  quiet();
  assert.equal(child.exitCode, null);
  assert.equal(child.signalCode, null);
  function probe(pid, dir) {
    mkdirSync(dir);
    const result = spawnSync(
      join(temp, 'observe'),
      ['probe', String(pid), app, 'Apricot 00000000', dir],
      {
        env: {
          ...env,
          GITHUB_ACTIONS: 'true',
          RUNNER_ENVIRONMENT: E.RUNNER_ENVIRONMENT,
        },
        stdio: 'ignore',
        timeout: 5000,
      }
    );
    const line = readFileSync(join(dir, 'probe.events'), 'utf8').trim();
    assert.ok(line.startsWith(`probe ${pid} `));
    const event = line.split(' ').slice(2).join(' ');
    failed = ` (observer: ${event})`;
    return { status: result.status, event };
  }
  const negative = probe(process.pid, join(root, 'negative'));
  assert.equal(negative.status, 1);
  assert.equal(negative.event, 'STOP child-identity');
  const positive = probe(child.pid, join(root, 'positive'));
  assert.equal(positive.status, 0);
  assert.ok(
    ['kernel-identity', 'kernel-and-launch-date'].includes(positive.event)
  );
  failed = '';
  console.log('Direct app launch:', positive.event);
  assert.equal(await closed, 0);
  quiet();
  writeFileSync(join(evidence, 'probe.events'), positive.event);
}
// Two distinct ad hoc bundles from the same source. No Developer ID,
// release credentials, private engine or historical binaries are involved.
async function makeFixture(name, file, identity) {
  const build = name === 'old' ? 900001 : 900002;
  const app = join(root, name + '-fixture', appName + '.app');
  const contents = join(app, 'Contents');
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  run('/usr/bin/ditto', [
    join(temp, 'planner'),
    join(contents, 'MacOS', appName),
  ]);
  writeFileSync(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.tuturuuu.desktop.canary</string>
<key>CFBundleExecutable</key><string>${appName}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>${build}</string>
<key>TuturuuuBuild</key><string>${build}</string>
</dict></plist>`
  );
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app]);
  const zip = join(root, name + '-fixture.zip');
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip]);
  const pub = /public key: (age1[a-z0-9]+)/u.exec(identity)[1];
  run(age, ['-r', pub, '-o', file, zip]);
  pins[name] = { build, zip: await sum(zip), cipher: await sum(file) };
}
function disposableIdentity() {
  run('/usr/bin/tar', [
    '-xzf',
    join(temp, 'age.tar.gz'),
    '-C',
    temp,
    'age/age-keygen',
  ]);
  return run(join(temp, 'age/age-keygen'), []);
}
async function rehearse() {
  try {
    await prepare();
    assert.notEqual(pins.old.zip, pins.new.zip);
    await check();
  } finally {
    seal();
  }
  assert.ok(existsSync(join(temp, 'observations.tar.age')));
  console.log(
    'Disposable save, upgrade, rollback and identity controls passed.'
  );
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

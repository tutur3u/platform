// Usage: trial.mjs, on a hosted Mac only. Offers of a made-up app on a made-up
// feed meet the updater of a private build. Every case ends with what is kept.
import {
  createCipheriv,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { READER } from '../../apps/desktop/app/src/main/private-update/github.ts';
import {
  GITHUB,
  plan,
  redirect,
  REPOSITORY,
  served,
  snapshot,
  startServer,
  stopServer,
  withdrawn,
} from './server.mjs';

const CHUNK = 64 * 1024 * 1024;
const HOUR = 3600_000;
const NAME = 'Tuturuuu (Canary).app';
const temp = mkdtempSync(join(realpathSync(tmpdir()), 'trial-'));
const RESULTS = join(temp, 'results.jsonl');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const note = (result) => {
  appendFileSync(RESULTS, `${JSON.stringify(result)}\n`);
  console.log(`RECORDED ${result.name}`);
};

const sshKey = (name) => {
  const file = join(temp, name);
  const args = ['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', file];
  execFileSync('ssh-keygen', args);
  return { file, open: readFileSync(`${file}.pub`, 'utf8').trim() };
};
const host = sshKey('host');
const reader = sshKey('reader');
const stranger = sshKey('stranger');
const approver = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const pem = approver.publicKey.export({ type: 'spki', format: 'pem' });
const feed = { repository: REPOSITORY, hostKey: host.open, approvalPem: pem };

/** A made-up app of about 70 MB, so that it comes in two parts. */
function appOf(build) {
  const folder = mkdtempSync(join(temp, 'app-'));
  const contents = join(folder, NAME, 'Contents');
  mkdirSync(join(contents, 'Resources'), { recursive: true });
  const body = randomBytes(70 * 1024 * 1024);
  writeFileSync(join(contents, 'Resources/body'), body);
  const values = {
    CFBundleIdentifier: 'com.tuturuuu.desktop.canary',
    CFBundleExecutable: 'Tuturuuu (Canary)',
    TuturuuuBuild: build,
    TuturuuuStoreFormats: 'trial-1',
    LumenDataFormat: 'trial-1',
  };
  const keys = Object.entries(values)
    .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
    .join('');
  writeFileSync(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${keys}</dict></plist>`
  );
  const file = join(folder, 'app.zip');
  const args = ['-c', '-k', '--keepParent', join(folder, NAME), file];
  execFileSync('/usr/bin/ditto', args);
  const zip = readFileSync(file);
  const start = randomBytes(16);
  const lock = createCipheriv('aes-128-ctr', Buffer.alloc(16, 1), start);
  const cipher = Buffer.concat([start, lock.update(zip)]);
  const parts = [cipher.subarray(0, CHUNK), cipher.subarray(CHUNK)];
  return { build, zip, cipher, parts, body: sha(body) };
}

/** `change` is signed with the rest. `late` is changed after the signature. */
function offer(name, app, { change = {}, late, key = approver, parts } = {}) {
  const record = {
    schema: 1,
    audience: 'owner',
    channel: 'desktop-canary',
    source: 'b'.repeat(40),
    minimumBuild: '47',
    target: 'darwin-arm64',
    expires: Date.now() + 6 * HOUR,
    size: app.zip.length,
    archive: sha(app.zip),
    pin: {
      build: app.build,
      arch: 'arm64',
      cdHash: sha(app.build).slice(0, 40),
      sha256: app.body,
    },
    cipher: {
      sha256: sha(app.cipher),
      size: app.cipher.length,
      chunks: app.parts.map(sha),
    },
    ...change,
  };
  const bytes = Buffer.from(JSON.stringify(record));
  const signature = sign(null, bytes, key.privateKey);
  const files = {
    'offer.json': late
      ? Buffer.from(JSON.stringify({ ...record, ...late }))
      : bytes,
    'offer.sig': signature,
  };
  for (const [i, part] of (parts ?? app.parts).entries())
    files[`${record.cipher.sha256}/${i}`] = part;
  snapshot(name, files);
  return name;
}

const jobs = join(temp, 'jobs');
mkdirSync(jobs);
let count = 0;
let before;
/** Only the last one stays, as each holds an app. */
const newRoot = () => {
  if (before) rmSync(before, { recursive: true, force: true });
  const root = join(temp, `root-${++count}`);
  mkdirSync(root, { mode: 0o700 });
  before = root;
  return root;
};
/** What is left of a download. Only `download-…` counts for the updater. */
const left = (root) =>
  readdirSync(root, { recursive: true }).filter((one) => !/\/.*\//u.test(one));

/** Runs the updater once. `on` may act at the steps where it waits. */
function take(root, { on = {}, build = '48', key = reader, trusted = host.open } = {}) {
  const file = join(jobs, `${++count}.json`);
  const tells = join(jobs, `${count}.authority`);
  const job = { root, feed: { ...feed, hostKey: trusted }, build, key: key.file, tells };
  writeFileSync(file, JSON.stringify({ ...job, holds: Object.keys(on) }));
  const began = Date.now();
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['--no-warnings', join(import.meta.dirname, 'client.mjs'), file],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    child.stdin.on('error', () => {});
    const steps = [];
    let end = null;
    let rest = '';
    let problem = '';
    child.stderr.on('data', (text) => (problem += text));
    child.stdout.on('data', (text) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (line.startsWith('{')) end = JSON.parse(line);
        else {
          steps.push(line);
          if (on[line]) {
            on[line](child);
            child.stdin.write('\n');
          }
        }
      }
    });
    child.once('close', (_code, signal) =>
      resolve({
        ...(end ?? { end: signal ?? 'broken', problem: problem.slice(0, 500) }),
        last: steps.at(-1) ?? null,
        ms: Date.now() - began,
        authority: existsSync(tells)
          ? JSON.parse(readFileSync(tells, 'utf8'))
          : null,
      })
    );
  });
}

/** The last look of the helper that swaps the apps, with its own program. */
function lastLook(authority) {
  const began = Date.now();
  const { status } = spawnSync(
    '/usr/bin/ssh-agent',
    [
      '/bin/sh',
      '-c',
      '/usr/bin/ssh-add -q "$0" 2>/dev/null; exec "$@"',
      reader.file,
      ...READER,
      ...[authority.repository, authority.hostKey, 'tip', '', authority.tip],
    ],
    { cwd: '/', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, stdio: 'ignore' }
  );
  return { isOffered: status === 0, ms: Date.now() - began };
}

async function one(name, root, options, more = {}) {
  const { authority, ...result } = await take(root, options);
  note({ name, ...result, ...more, left: left(root), asked: served().length });
  return { authority, ...result };
}

async function trial() {
  const app = appOf('49');
  const older = appOf('46');
  const named = { ...older, build: '49' };
  offer('good', app);
  const gone = withdrawn('good');

  // The good way, and how often it asks.
  plan('good');
  let root = newRoot();
  const good = await one('good', root);
  const requests = served().length;
  note({ name: 'good, last look', ...lastLook(good.authority) });
  // The same once more: nothing is loaded twice.
  plan('good');
  await one('good, again', root);

  const changed = Buffer.from(app.parts[1]);
  changed[1000] ^= 1;
  const last = app.parts[1];
  const day = 24 * HOUR;
  const cases = {
    'another key signed it': { key: other },
    'number changed later': {
      late: { pin: { build: '50', arch: 'arm64', cdHash: 'c'.repeat(40), sha256: app.body } },
    },
    'size changed later': { late: { size: app.zip.length - 1 } },
    'signed for another channel': { change: { channel: 'desktop-nightly' } },
    'signed for another group': { change: { audience: 'team' } },
    'signed for more than a day': { change: { expires: Date.now() + day + HOUR } },
    'its time is over': { change: { expires: Date.now() - 1000 } },
    'one byte of the file changed': { parts: [app.parts[0], changed] },
    'the file is shorter': { parts: [app.parts[0], last.subarray(1)] },
    'the file is longer': { parts: [app.parts[0], Buffer.concat([last, Buffer.from('x')])] },
    'a part is missing': { parts: [app.parts[0]] },
    'the unlocked size is wrong': { change: { size: app.zip.length - 1 } },
    'the unlocked file is another': { change: { archive: 'd'.repeat(64) } },
    'a newer one is needed first': { change: { minimumBuild: '48' }, build: '47' },
  };
  for (const [name, { build, ...options }] of Object.entries(cases)) {
    offer('wrong', app, options);
    plan('wrong');
    await one(name, newRoot(), { build });
  }
  offer('wrong', older, { change: { minimumBuild: '45' } });
  plan('wrong');
  await one('an older number', newRoot());
  offer('wrong', named);
  plan('wrong');
  await one('an older app with a newer number', newRoot());
  plan('good');
  await one('the same number', newRoot(), { build: '49' });
  plan('good');
  await one('a key that the feed does not know', newRoot(), { key: stranger });

  plan('good');
  await one('another server', newRoot(), { trusted: GITHUB });

  // The offer goes before each single request, and the connection is lost there.
  for (let n = 1; n <= requests; n++) {
    plan('good', n, gone);
    root = newRoot();
    await one(`withdrawn at request ${n} of ${requests}`, root);
    plan(gone);
    await one(`withdrawn at request ${n}, next check`, root);
  }
  for (const how of ['cut', 'half'])
    for (let n = 1; n <= requests; n++) {
      plan('good', n, how);
      root = newRoot();
      const result = await one(`${how} at request ${n} of ${requests}`, root);
      if (how === 'half' && result.end === 'ready') continue;
      plan('good');
      await one(`${how} at request ${n}, next check`, root);
    }

  // The offer goes, or the updater is killed, at each step between requests.
  const steps = ['offered', 'downloading', 'downloaded', 'unlocking', 'unpacking', 'assessing', 'confirming', 'confirmed', 'received'];
  for (const step of steps) {
    plan('good');
    root = newRoot();
    let since = 0;
    const result = await one(`withdrawn while ${step}`, root, {
      on: {
        [step]: () => {
          since = Date.now();
          plan(gone);
        },
      },
    });
    const look = lastLook(result.authority);
    note({ name: `withdrawn while ${step}, last look`, ...look, since: Date.now() - since });
  }
  for (const step of steps) {
    plan('good');
    root = newRoot();
    await one(`killed while ${step}`, root, {
      on: { [step]: (child) => child.kill('SIGKILL') },
    });
    plan('good');
    await one(`killed while ${step}, next check`, root);
  }
  // In the middle of loading and of unpacking.
  for (const [step, wait] of [['downloading', 700], ['downloading', 1500], ['unpacking', 60], ['unpacking', 200]]) {
    plan('good');
    root = newRoot();
    await one(`killed ${wait} ms into ${step}`, root, {
      on: { [step]: (child) => setTimeout(() => child.kill('SIGKILL'), wait) },
    });
    plan('good');
    await one(`killed ${wait} ms into ${step}, next check`, root);
  }

  // No right to write, and a full disk.
  plan('good');
  root = newRoot();
  chmodSync(root, 0o500);
  await one('no right to write', root);
  chmodSync(root, 0o700);
  await one('no right to write, next check', root);
  for (const [size, at] of [[1100, null], [1700, 'downloading'], [1700, 'unlocking'], [1700, 'unpacking']]) {
    const image = join(temp, `disk-${++count}.dmg`);
    const mount = join(temp, `disk-${count}`);
    const made = ['create', '-quiet', '-size', `${size}m`, '-fs', 'APFS', '-volname', `trial${count}`, image];
    execFileSync('/usr/bin/hdiutil', made);
    execFileSync('/usr/bin/hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', mount, image]);
    try {
      root = join(mount, 'root');
      mkdirSync(root, { mode: 0o700 });
      const filler = join(mount, 'filler');
      const fill = () => {
        const { bavail, bsize } = statfsSync(mount);
        const megabytes = Math.floor((bavail * bsize) / 2 ** 20) - 20;
        execFileSync('/usr/sbin/mkfile', [`${megabytes}m`, filler]);
      };
      plan('good');
      const name = at ? `disk full while ${at}` : 'too little room from the start';
      await one(name, root, at ? { on: { [at]: fill } } : {});
      if (!at) continue;
      rmSync(filler);
      plan('good');
      await one(`${name}, next check`, root);
    } finally {
      spawnSync('/usr/bin/hdiutil', ['detach', '-quiet', '-force', mount]);
    }
  }

  // The server takes the call and says nothing.
  plan('good', 1, 'hang');
  await one('silence', newRoot());
}

let code = 0;
spawn('caffeinate', ['-dimsu', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
const finish = () => {
  clearTimeout(late);
  note({ name: 'this Mac is as before', isGone: stopServer() });
  const args = ['-encrypt', '-binary', '-aes-256-cbc', '-outform', 'DER', '-in', RESULTS];
  const to = ['-out', join(process.env.RUNNER_TEMP, 'results.bin')];
  const pemFile = join(import.meta.dirname, 'results.pem');
  execFileSync('/usr/bin/openssl', ['smime', ...args, ...to, pemFile]);
  console.log(code ? 'ENDED EARLY' : 'ENDED');
  process.exit(code);
};
const late = setTimeout(() => {
  code = 1;
  finish();
}, 23 * 60_000);
try {
  startServer(readFileSync(host.file, 'utf8'), reader.open);
  redirect();
  await trial();
} catch (error) {
  code = 1;
  note({ name: 'the trial', error: String(error?.stack ?? error) });
}
finish();

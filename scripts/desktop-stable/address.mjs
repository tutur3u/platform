// Usage: address.mjs down, or `up` from the check of the update.
// Leads the name of the website to this Mac, for a hosted Mac that is thrown
// away afterwards. It makes a certificate authority for this one run. `down`
// puts back what was there before, looks at each part again and may run at any
// time, also twice or after half of `up`.
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isThere,
  run,
  runWith,
  stopApps,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { PUBLIC } from './contract.mjs';
import { PROBE } from './feed.mjs';
import { countIn, isOnlyHere, listenersIn, rightOf, undo } from './proof.mjs';

const HOST = new URL(PUBLIC.releases).hostname;
const folder = join(process.env.RUNNER_TEMP, 'address');
const at = (name) => join(folder, name);
const HOSTS = '/etc/hosts';
const SYSTEM = '/Library/Keychains/System.keychain';
const RIGHT = 'com.apple.trust-settings.admin';
const NAME = 'Tuturuuu update check';
const FEED_PROGRAM = join(import.meta.dirname, 'feed.mjs');
const LINES = `127.0.0.1 ${HOST}\n::1 ${HOST}\n`;

/** What macOS asks of a certificate: a name, a purpose and a short life. */
const LEAF = `subjectAltName=DNS:${HOST}\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\nbasicConstraints=critical,CA:FALSE\n`;
const AUTHORITY = `[req]\ndistinguished_name=name\nx509_extensions=ca\nprompt=no\n[name]\nCN=${NAME}\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n`;

const openssl = (...args) => run('/usr/bin/openssl', ...args);
function makeCertificates() {
  const rsa = ['-newkey', 'rsa:2048', '-nodes', '-sha256'];
  writeFileSync(at('ca.cnf'), AUTHORITY);
  writeFileSync(at('leaf.cnf'), LEAF);
  openssl(
    ...['req', '-x509', ...rsa, '-days', '2', '-config', at('ca.cnf')],
    ...['-keyout', at('ca.key'), '-out', at('ca.pem')]
  );
  openssl(
    ...['req', ...rsa, '-subj', `/CN=${HOST}`],
    ...['-keyout', at('leaf.key'), '-out', at('leaf.csr')]
  );
  openssl(
    ...['x509', '-req', '-sha256', '-days', '2', '-set_serial', '2'],
    ...['-in', at('leaf.csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key')],
    ...['-extfile', at('leaf.cnf'), '-out', at('leaf.pem')]
  );
  // Nobody can make a second certificate with it.
  rmSync(at('ca.key'));
}

/** Written before a step, so that `down` also knows one that broke off. */
const begin = (step) => appendFileSync(at('begun'), `${step}\n`);
const readRight = () =>
  run('sudo', 'security', 'authorizationdb', 'read', RIGHT);

/** Also what a command says when it finds nothing and ends with an error. */
function said(command, ...args) {
  const { error, status, stdout, stderr } = spawnSync(command, args, {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    killSignal: 'SIGKILL',
    timeout: 30_000,
  });
  if (error) throw error;
  return { status, stdout, stderr };
}
function listeners() {
  const { status, stdout, stderr } = said(
    ...['sudo', 'lsof', '-w', '-nP', '-iTCP:443', '-sTCP:LISTEN', '-Fn']
  );
  // It ends with 1 when nobody listens, and then it says nothing.
  if (stderr || (status !== 0 && (status !== 1 || stdout)))
    throw new Error('The listeners could not be read');
  return listenersIn(stdout);
}

const canConnect = (host) =>
  new Promise((resolve) => {
    const socket = connect({ host, port: 443, timeout: 3000 });
    const end = (is) => {
      socket.destroy();
      resolve(is);
    };
    socket.on('connect', () => end(true));
    socket.on('error', () => end(false));
    socket.on('timeout', () => end(false));
  });

/** No address of this Mac that others can use leads to the feed. */
async function assertOnlyHere() {
  if (!isOnlyHere(listeners())) throw new Error('Others could reach the feed');
  if (!(await canConnect('127.0.0.1')))
    throw new Error('The feed is not there');
  const outer = Object.entries(networkInterfaces()).flatMap(([name, all]) =>
    all
      .filter(({ internal }) => !internal)
      .map(({ address, scopeid }) => (scopeid ? `${address}%${name}` : address))
  );
  if (!outer.length) throw new Error('This Mac has no address to try');
  for (const address of outer)
    if (await canConnect(address)) throw new Error('Others can reach the feed');
}

/** How often the app has got all of this file so far. */
export const asked = (file) =>
  isThere(at('log')) ? countIn(readFileSync(at('log'), 'utf8'), file) : 0;

export async function up(version, release, list) {
  mkdirSync(folder, { mode: 0o700 });
  makeCertificates();
  // Without it, nothing could be put back, so nothing is changed.
  writeFileSync(at('right'), readRight(), { flag: 'wx' });
  writeFileSync(at('hosts'), readFileSync(HOSTS), { flag: 'wx' });
  if (listeners().length) throw new Error('Somebody uses the port already');
  begin('server');
  spawn(
    'sudo',
    [
      ...[process.execPath, FEED_PROGRAM, version, list, release],
      ...[at('leaf.pem'), at('leaf.key'), at('log'), at('pid')],
    ],
    {
      detached: true,
      env: { PATH: '/usr/bin:/bin' },
      stdio: 'ignore',
    }
  )
    .on('error', () => {})
    .unref();
  if (!(await until(20, () => isThere(at('pid')))))
    throw new Error('The feed did not start');
  await assertOnlyHere();
  begin('right');
  // Without this, macOS would ask an administrator on the screen.
  run('sudo', 'security', 'authorizationdb', 'write', RIGHT, 'allow');
  begin('certificate');
  run(
    ...['sudo', 'security', 'add-trusted-cert', '-d', '-r', 'trustRoot'],
    ...['-k', SYSTEM, at('ca.pem')]
  );
  begin('hosts');
  runWith(LINES, 'sudo', 'tee', '-a', HOSTS);
  forgetNames();
  // Asked as the app does it: by name, and with the trust of this Mac.
  const url = `${PUBLIC.releases}${list}?${PROBE}`;
  const answers = () =>
    works('/usr/bin/curl', '-qfsS', '--max-time', '5', '-o', at('list'), url);
  if (!(await until(20, answers)))
    throw new Error('This Mac does not answer for the website');
  const { currentRelease } = JSON.parse(readFileSync(at('list'), 'utf8'));
  if (currentRelease !== version)
    throw new Error('The website itself answered');
}

function forgetNames() {
  run('sudo', 'dscacheutil', '-flushcache');
  works('sudo', 'killall', '-HUP', 'mDNSResponder');
}
const need = (isDone) => {
  if (!isDone) throw new Error('It is still there');
};

/** In this order: the trust can only be removed while the right is open. */
const ACTIONS = {
  /** An app that still runs would find the real website a moment later. */
  apps: stopApps,
  async server() {
    if (isThere(at('pid'))) {
      const pid = readFileSync(at('pid'), 'utf8');
      const { stdout } = said('ps', '-o', 'args=', '-p', pid);
      if (stdout.includes(FEED_PROGRAM)) works('sudo', 'kill', '-KILL', pid);
    }
    need(await until(10, () => listeners().length === 0));
  },
  hosts() {
    run('sudo', 'cp', at('hosts'), HOSTS);
    forgetNames();
    need(readFileSync(HOSTS).equals(readFileSync(at('hosts'))));
  },
  certificate() {
    const print = openssl(
      ...['x509', '-noout', '-fingerprint', '-sha1', '-in', at('ca.pem')]
    );
    const sum = print.split('=')[1].replaceAll(':', '').trim();
    need(/^[0-9A-F]{40}$/u.test(sum));
    works('sudo', 'security', 'remove-trusted-cert', '-d', at('ca.pem'));
    works('sudo', 'security', 'delete-certificate', '-Z', sum, SYSTEM);
    need(
      !run('security', 'find-certificate', '-a', '-Z', SYSTEM).includes(sum)
    );
    const trusted = said('security', 'dump-trust-settings', '-d');
    const isRead =
      trusted.status === 0 || /No Trust Settings/iu.test(trusted.stderr);
    need(isRead && !trusted.stdout.includes(NAME));
  },
  right() {
    const before = readFileSync(at('right'), 'utf8');
    runWith(before, 'sudo', 'security', 'authorizationdb', 'write', RIGHT);
    need(rightOf(readRight()) === rightOf(before));
  },
};

/** Returns the names of what is left. */
export async function down() {
  if (!isThere(folder)) return [];
  const begun = isThere(at('begun'))
    ? readFileSync(at('begun'), 'utf8').split('\n')
    : [];
  const left = await undo(['apps', ...begun], ACTIONS);
  if (!left.length) rmSync(folder, { recursive: true });
  return left;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    if (process.argv[2] !== 'down') throw new Error('Unknown word');
    const left = await down();
    console.log(
      left.length ? `FAIL address: ${left.join(', ')}` : 'PASS address'
    );
    process.exitCode = left.length ? 1 : 0;
  } catch {
    console.log('FAIL address');
    process.exitCode = 1;
  }
}

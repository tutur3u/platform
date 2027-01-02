// Usage: address.mjs down, or `up` from the check of the update.
// Leads the name of the website to this Mac, for a hosted Mac that is thrown
// away afterwards. It makes a certificate authority for this one run. `down`
// puts back what was there before, looks at each part again and may run at any
// time, also twice or after half of `up`.
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
import { isHere, PROBE } from './feed.mjs';
import {
  canConnect,
  close,
  httpsRecord,
  open,
  publicAddresses,
  said,
} from './outside.mjs';
import { countIn, isOnlyHere, listenersIn, undo } from './proof.mjs';

const HOST = new URL(PUBLIC.releases).hostname;
const folder = join(process.env.RUNNER_TEMP, 'address');
const at = (name) => join(folder, name);
const HOSTS = '/etc/hosts';
const SYSTEM = '/Library/Keychains/System.keychain';
/** For this name alone, macOS asks the server that is named here. */
const RESOLVERS = '/etc/resolver';
const RESOLVER = join(RESOLVERS, HOST);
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
let step = 'start';
const begin = (name) => {
  step = name;
  appendFileSync(at('begun'), `${name}\n`);
};
/**
 * `security` can wait for a person. Only a limit below sudo ends it then. This
 * check keeps its own files to itself, but macOS has to read the trust setting.
 */
const asRoot = (...args) => [
  ...['sudo', '-n', '/usr/bin/perl', '-e'],
  'umask 022; alarm 30; exec @ARGV or exit 127',
  ...['/usr/bin/security', ...args],
];
/** Whether macOS takes the feed for the website, from its certificate alone. */
const isTrusted = () =>
  works(
    ...['security', 'verify-cert', '-L', '-p', 'ssl', '-n', HOST],
    ...['-c', at('leaf.pem')]
  );

function listeners() {
  const { status, stdout, stderr } = said(
    ...['sudo', 'lsof', '-w', '-nP', '-iTCP:443', '-sTCP:LISTEN', '-Fn']
  );
  // It ends with 1 when nobody listens, and then it says nothing.
  if (stderr || (status !== 0 && (status !== 1 || stdout)))
    throw new Error('The listeners could not be read');
  return listenersIn(stdout);
}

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

/** Every question to the feed and how each answer ended, for a closer look. */
export const traced = () =>
  isThere(at('log.trace')) ? readFileSync(at('log.trace'), 'utf8') : '';
/** From the next question on, the zip arrives slowly, or as fast as before. */
export const slowDown = (isSlow) =>
  isSlow
    ? writeFileSync(at('log.slow'), '')
    : rmSync(at('log.slow'), { force: true });
/** What `open` of outside.mjs needs to take its rules back. */
export const CLOSED = at('closed');

export async function up(...release) {
  try {
    await lead(...release);
  } catch (error) {
    // The log is public, and these are fixed words.
    console.log(`STOPPED address at ${step}`);
    throw error;
  }
}

async function lead(version, release, list) {
  mkdirSync(folder, { mode: 0o700 });
  makeCertificates();
  // Without it, nothing could be put back, so nothing is changed.
  writeFileSync(at('hosts'), readFileSync(HOSTS), { flag: 'wx' });
  if (listeners().length) throw new Error('Somebody uses the port already');
  if (isThere(RESOLVER)) throw new Error('Somebody answers the name already');
  if (isTrusted()) throw new Error('This Mac trusts the feed already');
  // The name still leads outside now.
  const addresses = publicAddresses(HOST);
  begin('server');
  spawn(
    'sudo',
    [
      ...[process.execPath, FEED_PROGRAM, version, list, release],
      ...[at('leaf.pem'), at('leaf.key'), at('log'), at('pid')],
      at('names'),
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
  begin('certificate');
  // Root may add the first one without a question. This happens only once.
  run(
    ...asRoot('add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'ssl'),
    ...['-k', SYSTEM, at('ca.pem')]
  );
  if (!(await until(10, isTrusted)))
    throw new Error('This Mac does not trust the feed');
  begin('hosts');
  runWith(LINES, 'sudo', 'tee', '-a', HOSTS);
  begin('names');
  // The updater of macOS also follows the HTTPS record of the name, which names
  // the public addresses. The file above replaces the plain addresses only.
  if (!isThere(RESOLVERS)) {
    writeFileSync(at('resolvers'), '');
    run('sudo', 'mkdir', '-m', '755', RESOLVERS);
  }
  const port = readFileSync(at('names'), 'utf8');
  runWith(`nameserver 127.0.0.1\nport ${port}\n`, 'sudo', 'tee', RESOLVER);
  // Neither macOS nor `down` could read them with the mask of this check.
  run('sudo', 'chmod', '644', RESOLVER);
  forgetNames();
  if (!(await until(20, isNameHere)))
    throw new Error('macOS asks others for the name');
  // Only now is nothing remembered that others said in the meantime.
  forgetNames();
  step = 'record';
  if (!(await until(30, () => httpsRecord(HOST) === 'none')))
    throw new Error('macOS still has the HTTPS record');
  begin('outside');
  await close(addresses, CLOSED);
  forgetNames();
  step = 'answer';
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

let looks = 0;
/** A new name each time, because macOS remembers the answers. */
async function isNameHere() {
  looks += 1;
  const found = await lookup(`ready-${looks}.${HOST}`, { all: true }).catch(
    () => []
  );
  return found.length > 0 && found.every(({ address }) => isHere(address));
}

async function isNameOutside() {
  const found = await lookup(HOST, { all: true }).catch(() => []);
  return found.length > 0 && !found.some(({ address }) => isHere(address));
}

function forgetNames() {
  run('sudo', 'dscacheutil', '-flushcache');
  works('sudo', 'killall', '-HUP', 'mDNSResponder');
}
const need = (isDone) => {
  if (!isDone) throw new Error('It is still there');
};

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
  outside: () => open(CLOSED),
  names() {
    run('sudo', 'rm', '-f', RESOLVER);
    need(!isThere(RESOLVER));
    if (isThere(at('resolvers')) && isThere(RESOLVERS))
      run('sudo', 'rmdir', RESOLVERS);
    forgetNames();
  },
  async hosts() {
    run('sudo', 'cp', at('hosts'), HOSTS);
    forgetNames();
    need(readFileSync(HOSTS).equals(readFileSync(at('hosts'))));
    // The name has to lead to the real website again.
    need(await until(20, isNameOutside));
  },
  async certificate() {
    const print = openssl(
      ...['x509', '-noout', '-fingerprint', '-sha1', '-in', at('ca.pem')]
    );
    const sum = print.split('=')[1].replaceAll(':', '').trim();
    need(/^[0-9A-F]{40}$/u.test(sum));
    // Taking back the setting itself can wait for a person. Without the
    // certificate it applies to nothing that the feed sends.
    works(...asRoot('delete-certificate', '-Z', sum, SYSTEM));
    need(
      !run('security', 'find-certificate', '-a', '-Z', SYSTEM).includes(sum)
    );
    need(await until(10, () => !isTrusted()));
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

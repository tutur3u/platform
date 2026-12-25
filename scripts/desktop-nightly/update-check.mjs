// Usage: update-check.mjs FILES NEW_FOLDER VERSION:ZIP_SHA256
//   VERSION:ZIP_SHA256:LIST_SHA256 [the same for a third version]
// on a hosted Mac only. Lets signed apps update themselves BEFORE their list is
// public. FILES has the folders first, second and third with their files. On this
// Mac alone, the public address leads to private-list.mjs, and a root made for
// this run is trusted. Nothing in the apps, in their address or in macOS's look
// at signatures is changed.
//
// macOS's updater loads the zip in a way that also follows the HTTPS record of
// the name, which /etc/hosts can't replace. So this Mac also answers the name
// itself, and the public addresses are closed on it until the end. Before an app
// is opened, a small program asks as the updater does, without and with this.
// Unless both ways end as they should, the log says STOPPED and it is over.
//
// Then the refusals: a server that this Mac doesn't trust, a zip with another
// sum, one that was changed and one that others signed. Then the first version
// updates itself to the second one, and that one to the third with the same
// entries: once by quitting, once with "Restart Now". Every entry is made up.
// The log is public: it gets the short name of each check, PASS or FAIL, for
// some a number or a fixed word, which address was asked for, and what was sent.
// NEW_FOLDER/shown keeps pictures.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { lookup } from 'node:dns/promises';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect, isIP, isIPv6 } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertInfo,
  DATA_NAME,
  IDENTIFIER,
  PRODUCT,
  readInfo,
} from './app-info.mjs';
import {
  addProject,
  addRecord,
  call,
  hasRecord,
  keyPlace,
  longAnswer,
  readKey,
  saveKey,
  versionOf,
} from './lumen-use.mjs';
import { asked, changedList, hintsOf, HOST, offer } from './private-list.mjs';
import { assertFeed } from './public-download.mjs';
import {
  describeFile,
  FEED,
  FEED_URL,
  UPDATE,
  updateFeed,
} from './release-files.mjs';
import { assertRequirement, assertSignatures, TEAM } from './signature.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check changes the login keychain: hosted Macs only');
const [files, target, ...named] = process.argv.slice(2);
/** Lumen's engine in each version, as its engine.json names it. */
const ENGINES = {
  '0.9.9': '0.7.0',
  '1.0.0': '0.7.0',
  '1.0.3': '0.7.1',
  '1.0.4': '0.7.1',
};
const versions = named.map((text, index) => {
  const [version, sum, listSum, ...rest] = text.split(':');
  const sums = index === 0 ? [sum] : [sum, listSum];
  if (
    !Object.hasOwn(ENGINES, version) ||
    !sums.every((it) => /^[0-9a-f]{64}$/u.test(it ?? '')) ||
    (index === 0 && listSum !== undefined) ||
    rest.length
  )
    throw new Error('Each version needs its sums');
  const place = join(resolve(files), ['first', 'second', 'third'][index] ?? '');
  return {
    version,
    sum,
    listSum,
    engine: ENGINES[version],
    zip: join(place, UPDATE),
    list: join(place, FEED),
  };
});
if (versions.length < 2 || versions.length > 3)
  throw new Error('Two or three versions are needed');
process.umask(0o077);

const folder = resolve(target);
const shown = join(folder, 'shown');
const hands = join(folder, 'hands');
const address = join(folder, 'address');
const app = join('/Applications', `${PRODUCT}.app`);
const program = join(app, 'Contents/MacOS', PRODUCT);
const engineFile = join(app, 'Contents/Resources/lumen/lumen');
const support = join(homedir(), 'Library/Application Support', DATA_NAME);
const lumenData = join(support, 'Lumen/data');
/** Of a keychain and a key that are made up for this run. */
const PASSWORD = 'made-up';
const KEY = `sk-made-up-${randomUUID()}`;
const TASK = 'Buy rice';
/** The app that is installed, and the one that it should become. */
let from = versions[0];
let to = versions[1];
/** Stands before every line of the log. */
let part = 'before';
const wantedApp = () => join(folder, 'wanted', to.version, `${PRODUCT}.app`);
const cache = join(homedir(), 'Library/Caches', IDENTIFIER);
const LUMEN = '^(Explorer|Datasets|Open menu)$';
const QUESTION = '^An update is ready$';
const NOTICE = '^A new version is ready$';
const UPDATE_ITEM = [PRODUCT, 'Restart to Update'];
const REMINDER = ['File', 'Remind me to export'];
const RETURN = '36';
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 120_000 };
const MINUTES = 34;

/** What a command says stays out of the log, also when it fails. */
const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;
/** For commands that also end with an error when they find nothing. */
function said(command, ...args) {
  const { error, stdout } = spawnSync(command, args, LIMITS);
  if (error) throw error;
  return stdout.trim();
}

let failed = 0;
let last = 'the start';
/** The word is a number or a fixed code, never a path or an entry. */
function check(name, passed, word = '') {
  const more = /^[\w ,.-]{1,64}$/u.test(word) ? ` (${word})` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'} [${part}] ${name}${more}`);
  last = `${part} ${name}`;
  if (passed) return;
  failed += 1;
  picture(`fail-${failed}`);
}
/** Of the server and the updater: addresses and reasons, on one line. */
const plain = (line) => line.replace(/[^\w ,.:/-]/gu, '?').slice(0, 300);
const hear = (kind, line) =>
  console.log(`HEARD [${part}] ${kind} ${plain(line)}`);
const picture = (name) =>
  works('screencapture', '-x', join(shown, `${name}.png`));

async function until(seconds, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}

/** Processes by the start of their line: the program's path, then arguments. */
const processesOf = (start) =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) +(.*)$/u))
    .filter((parts) => parts?.[2].startsWith(start))
    .map(([, pid, line]) => ({ pid: Number(pid), line }));
const versionNow = () => {
  try {
    return readInfo(app).CFBundleShortVersionString;
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
/**
 * The part of macOS that installs, once per user and app. Its line stays there
 * afterwards, with a dash instead of the number of its process.
 */
const isInstalling = () =>
  said('launchctl', 'list')
    .split('\n')
    .some((line) => /^\d/u.test(line) && line.endsWith(`${IDENTIFIER}.ShipIt`));
/** The part of macOS that asks the person. Nobody answers here. */
const isAsking = () => said('pgrep', '-x', 'SecurityAgent') !== '';

/** One start of the app, by a person or by the installer. */
class Started {
  constructor(pid) {
    this.pid = pid;
  }
  /** The app says into `errors` what macOS's updater told it. */
  static async open(errors = null) {
    const { HOME, PATH, TMPDIR, USER } = process.env;
    const more = errors ? ['--stderr', errors] : [];
    execFileSync('open', [...more, '-a', app], {
      ...LIMITS,
      env: { HOME, PATH, TMPDIR, USER },
      stdio: 'pipe',
    });
    const pid = await until(20, () => processesOf(program)[0]?.pid);
    if (!pid) throw new Error('The app did not start');
    return new Started(pid);
  }
  #use = (...args) => works(hands, String(this.pid), ...args);
  shows = (pattern, seconds = 10) =>
    this.#use('wait', String(seconds), pattern);
  async gone(pattern) {
    return Boolean(await until(10, () => !this.shows(pattern, 0)));
  }
  press = (pattern) => this.#use('press', pattern);
  click = (pattern) => this.#use('click', pattern, 'left');
  menu = (...names) => this.#use('menu', ...names);
  /** "marked", "plain" or that there is none. It waits ten seconds for it. */
  item = (...names) => said(hands, String(this.pid), 'item', ...names);
  get isRunning() {
    return processesOf(program).some(({ pid }) => pid === this.pid);
  }
  async lumen() {
    if (!this.menu('Go', 'Lumen')) throw new Error('Lumen is not in the menu');
    const session = await until(60, sessionNow);
    if (!session) throw new Error('The engine does not answer');
    return session;
  }
  /** Home has a field with the same name, so Tasks has to be there first. */
  async tasks() {
    const isThere =
      this.menu('Go', 'Tasks') &&
      this.shows('^New list$', 30) &&
      (await this.gone('^Nothing planned today'));
    await sleep(500);
    return isThere;
  }
  /** As somebody who used another program meanwhile. */
  async comesBack() {
    run('open', '-a', 'Finder');
    await sleep(1500);
    run('open', '-a', app);
    return this.shows(QUESTION, 20);
  }
  async quit() {
    process.kill(this.pid, 'SIGTERM');
    if (await until(20, () => !this.isRunning)) return;
    process.kill(this.pid, 'SIGKILL');
    throw new Error('The app did not quit');
  }
}

/** What the running engine wrote into its folder, once it answers. */
async function sessionNow() {
  try {
    const file = readFileSync(join(lumenData, 'lumen.pid'), 'utf8');
    const { port, open } = JSON.parse(file);
    if (open !== false) return null;
    const secret = readFileSync(join(lumenData, 'session-token'), 'utf8');
    const session = {
      origin: `http://127.0.0.1:${port}`,
      secret: secret.trim(),
    };
    return (await call(session, 'GET', 'meta')).status === 200 ? session : null;
  } catch {
    return null;
  }
}

/** The first keychain in the list is where the app and the engine save. */
function newKeychain() {
  const path = join(homedir(), 'Library/Keychains/update-check.keychain-db');
  run('security', 'create-keychain', '-p', PASSWORD, path);
  run('security', 'unlock-keychain', '-p', PASSWORD, path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}

const ruleOf = (path) => said('codesign', '-d', '-r-', path);

/** Nothing of a file is used before it is the allowed one. */
async function checkFiles() {
  for (const { version, sum, listSum, zip, list } of versions) {
    const isAllowed = async (path, wanted) =>
      (await describeFile(path)).sha256 === wanted;
    if (!(await isAllowed(zip, sum))) throw new Error('This is another zip');
    check(`zip ${version}`, true, sum);
    if (!listSum) continue;
    if (!(await isAllowed(list, listSum)))
      throw new Error('This is another list');
    assertFeed(JSON.parse(readFileSync(list, 'utf8')), version, sum);
    check(`list ${version}`, true, listSum);
    const place = join(folder, 'wanted', version);
    run('ditto', '-x', '-k', zip, place);
  }
}

let offers = 0;
/** What the server answers from now on, and what it hears meanwhile. */
function offering({
  version = to.version,
  list = to.list,
  zip = to.zip,
  stranger = false,
} = {}) {
  offers += 1;
  const id = offers;
  offer(address, { id, version, list, zip, stranger });
  const heard = (kind) => asked(address, id).filter((it) => it.kind === kind);
  const count = (kind, ending) =>
    heard(kind).filter(({ path }) => path.endsWith(ending)).length;
  return {
    lists: () => count('asked', FEED),
    zips: () => count('sent', UPDATE),
    refused: () => heard('refused').length,
    zipsAsked: () => count('asked', UPDATE),
    /** The updater got this file from here, once and whole. */
    async sentOnce() {
      const { sha256, size } = await describeFile(zip);
      const sent = heard('sent').filter(({ path }) => path.endsWith(UPDATE));
      const isThis = ({ bytes, sum, isWhole }) =>
        isWhole && bytes === size && sum === sha256;
      return (
        sent.length === 1 && count('asked', UPDATE) === 1 && isThis(sent[0])
      );
    },
    /** Every address, every file and every refused connection, in order. */
    tell() {
      for (const it of asked(address, id)) {
        const { kind, code, path, status, bytes, sum } = it;
        const word = it.isWhole === false ? 'a part' : 'whole';
        const line = {
          asked: `${status} ${path} ${word}`,
          refused: code,
          sent: `${path} ${bytes} bytes ${sum} ${word}`,
        }[kind];
        if (line) hear(kind, line);
      }
      hear(
        'tries',
        `${triesOutside()} blocked packets to the public addresses`
      );
    },
  };
}

/** `more` are the options of tee. */
function writeAsRoot(path, text, ...more) {
  const { HOME, PATH } = process.env;
  execFileSync('sudo', ['-n', 'tee', ...more, path], {
    ...LIMITS,
    env: { HOME, PATH },
    input: text,
    stdio: 'pipe',
  });
}
/** macOS remembers what a name was. */
function forgetNames() {
  run('sudo', '-n', 'dscacheutil', '-flushcache');
  works('sudo', '-n', 'killall', '-HUP', 'mDNSResponder');
}

/** Only on this Mac, the public name leads to the server beside this check. */
async function startServer() {
  mkdirSync(address);
  offering();
  const script = join(import.meta.dirname, 'private-list.mjs');
  const options = { detached: true, stdio: 'ignore' };
  const server = spawn(process.execPath, [script, address, '443'], options);
  server.unref();
  process.on('exit', () => server.kill('SIGKILL'));
  const isReady = () => existsSync(join(address, 'ready'));
  if (!(await until(20, isReady))) throw new Error('The server did not start');
  writeAsRoot('/etc/hosts', `\n127.0.0.1 ${HOST}\n::1 ${HOST}\n`, '-a');
  forgetNames();
  const isHere = async () =>
    (await lookup(HOST, { all: true })).every(({ address: it }) =>
      ['127.0.0.1', '::1'].includes(it)
    );
  // Otherwise the app would ask the real address.
  if (!(await until(20, isHere))) throw new Error('The name leads elsewhere');
  check('the name leads to this Mac', true);
}

/**
 * The list and then the zip, as Squirrel.Mac asks for them. It ends with the
 * first bytes of the zip. For itself alone it also trusts the root in a file.
 */
const FETCH = String.raw`
import Foundation
let given = CommandLine.arguments
let pem = try! String(contentsOfFile: given[3], encoding: .utf8)
let body = pem.split(separator: "\n").filter { !$0.hasPrefix("-") }.joined()
let root = SecCertificateCreateWithData(nil, Data(base64Encoded: body)! as CFData)!
var met = "nobody"
final class Zip: NSObject, URLSessionDownloadDelegate {
  func urlSession(_ s: URLSession, didReceive c: URLAuthenticationChallenge, completionHandler done: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    guard let trust = c.protectionSpace.serverTrust else { return done(.performDefaultHandling, nil) }
    SecTrustSetAnchorCertificates(trust, [root] as CFArray)
    SecTrustSetAnchorCertificatesOnly(trust, false)
    let isTrusted = SecTrustEvaluateWithError(trust, nil)
    let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate] ?? []
    met = chain.last.flatMap { SecCertificateCopySubjectSummary($0) as String? } ?? "nobody"
    done(isTrusted ? .useCredential : .performDefaultHandling, isTrusted ? URLCredential(trust: trust) : nil)
  }
  func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didFinishDownloadingTo l: URL) {}
  func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didWriteData b: Int64, totalBytesWritten w: Int64, totalBytesExpectedToWrite e: Int64) { t.cancel() }
  func urlSession(_ s: URLSession, task: URLSessionTask, didFinishCollecting m: URLSessionTaskMetrics) {
    for it in m.transactionMetrics {
      let status = (it.response as? HTTPURLResponse)?.statusCode ?? 0
      print("zip \(it.networkProtocolName ?? "none") \(it.remoteAddress ?? "none") \(status) \(met)")
    }
  }
  func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError e: Error?) { exit(0) }
}
let session = URLSession(configuration: .default, delegate: Zip(), delegateQueue: nil)
var list = URLRequest(url: URL(string: given[1])!)
list.cachePolicy = .reloadIgnoringCacheData
NSURLConnection.sendAsynchronousRequest(list, queue: OperationQueue()) { answer, _, _ in
  session.downloadTask(with: URLRequest(url: URL(string: given[2])!)).resume()
}
RunLoop.main.run(until: Date(timeIntervalSinceNow: 40))
`;
/** The only version whose files are public in every use of this check. */
const PUBLIC = '1.0.0';
const TRIES = 5;
const LOCAL = ['127.0.0.1', '::1'];
/** With a fixed text, which the log may hold. */
class Unproven extends Error {}

let fetches = 0;
/** A new program each time, so macOS remembers nothing of the one before. */
function fetchOnce() {
  fetches += 1;
  const name = `update-proof-${fetches}`;
  copyFileSync(join(folder, 'update-proof'), join(folder, name));
  const { zip } = versions.find(({ version }) => version === PUBLIC);
  const server = offering({ version: PUBLIC, zip });
  const url = new URL(`../${PUBLIC}/${UPDATE}`, FEED_URL).href;
  const root = join(address, 'root.pem');
  const { stdout } = spawnSync(
    join(folder, name),
    [FEED_URL, url, root],
    LIMITS
  );
  for (const kind of ['Caches', 'HTTPStorages'])
    rmSync(join(homedir(), 'Library', kind, name), {
      force: true,
      recursive: true,
    });
  const [, how, from, status, who] =
    /^zip (\S+) (\S+) (\d+) (.+)$/mu.exec(stdout ?? '') ?? [];
  const isHere = LOCAL.includes(from) && status === '200';
  // The Mac doesn't trust the root, so the list ends as a refused connection.
  const list = server.refused() > 0 ? 'here' : 'elsewhere';
  const zipFrom = `${from ?? 'nowhere'} by ${how ?? 'nothing'}, ${status ?? 0}`;
  hear('proof', `${fetches}, list ${list}, zip ${zipFrom}, ${who ?? 'nobody'}`);
  return {
    from,
    isHere: isHere && server.zipsAsked() === 1,
    isOutside:
      isIP(from ?? '') > 0 && !LOCAL.includes(from) && server.zipsAsked() === 0,
  };
}
const fiveHere = () => {
  let here = 0;
  for (let i = 0; i < TRIES; i += 1) here += fetchOnce().isHere ? 1 : 0;
  hear('proof', `${here} of ${TRIES} from here`);
  return here === TRIES;
};

/** What macOS itself knows of the name's record of the type HTTPS. */
function httpsRecord() {
  const options = { ...LIMITS, timeout: 5000 };
  const { stdout } = spawnSync('dns-sd', ['-Q', HOST, '65'], options);
  const line = /^.+ Add .+$/mu.exec(stdout ?? '')?.[0];
  const word = line?.includes('No Such Record') ? 'none' : 'there';
  return line ? word : 'no answer';
}
function publicAddresses() {
  const dig = (type) => said('dig', '+short', HOST, type);
  const all = [dig('A'), dig('AAAA')].flatMap((it) => it.split('\n'));
  const found = [...all, ...hintsOf(dig('TYPE65'))].filter((it) => isIP(it));
  // One address can be written in two ways.
  const short = (it) => (isIPv6(it) ? new URL(`http://[${it}]`).hostname : it);
  return [...new Set(found.map((it) => short(it).replace(/[[\]]/gu, '')))];
}

/** "open", "refused" or "silent". Nobody answers the made-up words over UDP. */
function reach(ip, kind) {
  return new Promise((done) => {
    const isStream = kind === 'tcp';
    const socket = isStream
      ? connect({ host: ip, port: 443 })
      : createSocket(isIPv6(ip) ? 'udp6' : 'udp4');
    let word = null;
    const end = (it) => {
      if (word) return;
      word = it;
      if (isStream) socket.destroy();
      else socket.close();
      done(word);
    };
    setTimeout(end, isStream ? 5000 : 2000, 'silent').unref();
    socket.on('error', () => end('refused'));
    if (isStream) return socket.once('connect', () => end('open'));
    const say = () => word ?? socket.send('made up');
    socket.connect(443, ip, () => {
      say();
      setTimeout(say, 500).unref();
    });
  });
}

/** Beside macOS's own rules, in a place that they leave for more. */
const ANCHOR = 'com.apple/update-check';
let closed = [];
const pf = (...args) => said('sudo', '-n', 'pfctl', ...args);
/** Each rule, and below it how often it met something. */
const rulesNow = () => pf('-a', ANCHOR, '-v', '-s', 'rules');
const isClosed = () =>
  /^Status: Enabled/mu.test(pf('-s', 'info')) &&
  pf('-s', 'rules').includes('anchor "com.apple/*"') &&
  rulesNow().match(/^block return out quick /gmu)?.length === closed.length * 2;
let counted = 0;
/** Since the last time, for the log. */
function triesOutside() {
  if (!closed.length) return 0;
  const all = [...rulesNow().matchAll(/ Packets: (\d+)/gu)];
  const before = counted;
  counted = all.reduce((sum, [, one]) => sum + Number(one), 0);
  return counted - before;
}
async function closeAddresses(addresses) {
  const isOpen = async (ip) => (await reach(ip, 'tcp')) === 'open';
  const open = [];
  for (const ip of addresses) if (await isOpen(ip)) open.push(ip);
  if (!open.some((it) => !isIPv6(it)))
    throw new Unproven('the public addresses were closed before');
  if (!open.some((it) => isIPv6(it))) hear('proof', 'this Mac has no IPv6');
  const file = join(folder, 'closed');
  const all = `{ ${addresses.join(' ')} }`;
  writeFileSync(
    file,
    `block return out quick proto { tcp udp } from any to ${all}\n`
  );
  // Where nothing is loaded yet, macOS's own rules come first.
  if (!pf('-s', 'rules')) run('sudo', '-n', 'pfctl', '-f', '/etc/pf.conf');
  if (!pf('-s', 'rules').includes('anchor "com.apple/*"'))
    throw new Unproven('macOS has no place for more rules');
  run('sudo', '-n', 'pfctl', '-a', ANCHOR, '-f', file);
  run('sudo', '-n', 'pfctl', '-E');
  closed = addresses;
  if (!isClosed()) throw new Unproven('the rules are not there');
  for (const ip of open)
    for (const kind of ['tcp', 'udp']) {
      const word = await reach(ip, kind);
      hear('proof', `${kind} to ${ip} ${word}`);
      if (word !== 'refused')
        throw new Unproven('a public address can still be reached');
    }
  hear('proof', `${triesOutside()} blocked packets while looking`);
}

/** For this name and no other, macOS asks the server beside this check. */
async function answerName() {
  const port = readFileSync(join(address, 'names'), 'utf8');
  run('sudo', '-n', 'mkdir', '-p', '/etc/resolver');
  writeAsRoot(`/etc/resolver/${HOST}`, `nameserver 127.0.0.1\nport ${port}\n`);
  forgetNames();
  let looks = 0;
  let found = [];
  const isAsked = async () => {
    looks += 1;
    const name = `ready-${looks}.${HOST}`;
    found = await lookup(name, { all: true }).catch(() => []);
    return found.length > 0 && found.every((it) => LOCAL.includes(it.address));
  };
  const isOurs = await until(20, isAsked);
  const all = found.map((it) => it.address).join(' ');
  hear('proof', `${looks} looks, the name leads to ${all || 'nothing'}`);
  if (!isOurs) throw new Unproven('macOS asks others for the name');
  forgetNames();
}

/** Why a zip could come from elsewhere, and that it can't from now on. */
async function proveWay(addresses) {
  const record = httpsRecord();
  hear('proof', `the HTTPS record is ${record}`);
  let outside = null;
  for (let i = 0; i < TRIES && !outside; i += 1) {
    const one = fetchOnce();
    if (one.isOutside) outside = one.from;
  }
  if (!outside)
    throw new Unproven('without a change, no zip came from outside');
  check('without a change, the zip comes from outside', true);

  await answerName();
  const later = httpsRecord();
  hear('proof', `the HTTPS record is ${later}`);
  if (record !== 'there' || later !== 'none')
    throw new Unproven('the HTTPS record is not there first and gone later');
  if (!fiveHere())
    throw new Unproven('with our own DNS answer, a zip came from outside');
  check('with our own DNS answer alone, every zip comes from here', true);

  await closeAddresses([...new Set([...addresses, outside])]);
  forgetNames();
  if (!fiveHere()) throw new Unproven('with both changes, a zip was missing');
  check('with both, every zip comes from here', true);
  hear('cause', 'the zip followed the DNS answer for the name, not etc hosts');
}
async function prove(addresses) {
  part = 'proof';
  const source = join(folder, 'update-proof.swift');
  writeFileSync(source, FETCH);
  try {
    run('swiftc', '-O', source, '-o', join(folder, 'update-proof'));
    await proveWay(addresses);
  } catch (error) {
    const why = error instanceof Unproven ? error.message : 'a step failed';
    console.log(`STOPPED [${part}] before the first app: ${plain(why)}`);
    throw error;
  }
}

/** Whether macOS takes this server for the real one. */
const isTrusted = (name = 'root') =>
  works(
    ...['security', 'verify-cert', '-L', '-p', 'ssl', '-n', HOST],
    ...['-c', join(address, `${name}.site.pem`)]
  );
/** The root of this run, for servers alone, in the settings of this Mac. */
async function trust() {
  // macOS lets root add the first one without a person. It may ask one about a
  // second try or about taking it back, so this happens once and stays. Only a
  // limit beneath sudo can end a command of root's.
  const limit = ['/usr/bin/perl', '-e', 'alarm 30; exec @ARGV or exit 127'];
  const adding = spawn(
    'sudo',
    [
      ...['-n', ...limit, '/usr/bin/security', 'add-trusted-cert', '-d'],
      ...['-r', 'trustRoot', '-p', 'ssl'],
      ...['-k', '/Library/Keychains/System.keychain'],
      join(address, 'root.pem'),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let words = '';
  for (const output of [adding.stdout, adding.stderr])
    output.on('data', (more) => {
      words += more;
    });
  let ended = null;
  adding.on('error', ({ code }) => {
    ended = code;
  });
  adding.on('close', (code, signal) => {
    ended ??= code ?? signal;
  });
  const hasEnded = () => ended !== null;
  await until(25, hasEnded);
  // A window with a question is gone once the command is.
  const asks = isAsking();
  if (ended !== 0 || asks) picture('trust');
  await until(15, hasEnded);
  if (ended !== 0 || asks) {
    const reason = words.trim().replace(/\/\S+/gu, 'a path');
    const line = `exit ${ended}, asks ${asks}, ${reason || 'no words'}`;
    hear('trust', line);
    throw new Error('This Mac trusts no other root');
  }
  check('trusted', isTrusted());
  check('no stranger is trusted', !isTrusted('stranger'));
}

/**
 * The public address lets a list be kept for five minutes, so the one of the
 * part before could still count. A person's app looks again an hour later.
 */
const forgetAnswers = () => rmSync(cache, { force: true, recursive: true });
/** As after the first installation, also for macOS's updater. */
function forget() {
  for (const path of [support, cache, `${cache}.ShipIt`])
    rmSync(path, { force: true, recursive: true });
}

/** What the app says of its updater, in a start with a file for it. */
const updaterSaid = (file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.includes('[updater] '))
    .map((line) => line.slice(line.indexOf('[updater] ')));

/**
 * One start with something that must not be installed. `reached` says that the
 * app really got that far. It looks only once after a start. Without a reason,
 * macOS's updater must never have started. Otherwise it has to name this one,
 * and the app shows its notice, so the person hears of it. With `current`, a list
 * without anything newer, there are entries before it, which have to stay.
 */
async function refuses(name, offered, reached, reason = null, current = null) {
  part = `refused, ${name}`;
  const errors = join(folder, `errors-${offers}`);
  writeFileSync(errors, '');
  forget();
  await installOld('installed');
  let entries = null;
  if (current) {
    offering({ list: current });
    const first = await Started.open();
    entries = await fill(first);
    await first.quit();
    forgetAnswers();
  }
  const server = offering(offered);
  const started = await Started.open(errors);
  const isThere = Boolean(await until(120, () => reached(server)));
  check('it got there', isThere);
  // Without our file, nothing after this would say anything about it.
  if (!isThere) {
    server.tell();
    throw new Error('The updater asked somebody else');
  }
  if (reason) {
    check('it is told', started.shows(NOTICE, 120));
    picture(name.replaceAll(' ', '-'));
    check('later', started.press('^Later$') && (await started.gone(NOTICE)));
  }
  await sleep(5000);
  const lines = updaterSaid(errors);
  const isNamed = lines.length > 0 && lines.every((it) => reason?.test(it));
  if (reason) check('the reason', isNamed);
  else check('its updater never started', lines.length === 0);
  for (const line of lines) console.log(`SAID [${part}] ${plain(line)}`);
  check('nothing is offered', started.item(...UPDATE_ITEM) !== 'plain');
  check('no notes', !existsSync(join(support, 'updates')));
  await started.quit();
  await sleep(5000);
  check('it stays', versionNow() === from.version && !isInstalling());
  if (offered.zip) check('our zip once', await server.sentOnce());
  server.tell();
  if (current) {
    offering({ list: current });
    forgetAnswers();
    const again = await Started.open();
    await hasAll(again, 'still', entries, from);
    await again.quit();
  }
  return server;
}

/**
 * The new app packed again, with one more byte in it, and signed by nobody we
 * know. Only the first list names a wrong sum.
 */
async function badZips() {
  const signed = readFileSync(to.list, 'utf8');
  const make = async (name, change, fields = {}) => {
    const place = join(folder, name);
    const copy = join(place, `${PRODUCT}.app`);
    mkdirSync(place);
    run('ditto', wantedApp(), copy);
    change(copy);
    const zip = join(folder, `${name}.zip`);
    run('ditto', '-c', '-k', '--keepParent', copy, zip);
    rmSync(place, { recursive: true });
    const list = join(folder, `${name}.json`);
    const { sha256, size } = await describeFile(zip);
    writeFileSync(list, changedList(signed, { sha256, size, ...fields }));
    return { list, zip, sha256 };
  };
  const changed = make('changed', (copy) => {
    appendFileSync(join(copy, 'Contents/Resources/app.asar'), 'x');
    check('the changed one is broken', !works('codesign', '--verify', copy));
  });
  const foreign = make('foreign', (copy) => {
    run('codesign', '--force', '--deep', '-s', '-', copy);
    const verify = ['--verify', '--deep', '--strict', copy];
    check('the foreign one is whole', works('codesign', ...verify));
  });
  // The right app in a zip of our own, so the updater has to name our sum.
  const again = make(
    'other-sum',
    (copy) => {
      // The date of the folder alone makes it another zip.
      run('touch', copy);
      check('the same one is ours', works('codesign', '--verify', copy));
    },
    { sha256: '0'.repeat(64) }
  );
  // And one that names the older app itself, so there is nothing newer.
  const current = join(folder, 'current.json');
  // Without a date the app can't read a list, and does as if there were none.
  const { pub_date: date } = JSON.parse(signed).releases[0].updateTo;
  const same = updateFeed(from.version, date, await describeFile(from.zip));
  writeFileSync(current, JSON.stringify(same));
  const sum = await again;
  check('the same one has another sum', sum.sha256 !== to.sum);
  return { changed: await changed, foreign: await foreign, sum, current };
}

async function refusals() {
  part = 'refused';
  const { changed, foreign, sum, current } = await badZips();
  check('not trusted yet', !isTrusted());
  // The app itself reads the list first. Without it, macOS's updater never
  // starts, so this shows only that the app itself refuses the server.
  const wasRefused = (server) => server.refused() > 0;
  const first = await refuses('no certificate', {}, wasRefused);
  check('no list and no zip', first.lists() === 0 && first.zips() === 0);
  part = 'certificate';
  await trust();
  // The app reads the list, and then macOS's updater meets another server.
  const later = (server) => server.lists() > 0 && server.refused() > 0;
  const turned = { stranger: true };
  const server = /certificate|SSL|secure connection/iu;
  const second = await refuses('another server', turned, later, server);
  check('one list and no zip', second.lists() === 1 && second.zips() === 0);
  const hasZip = (server) => server.zips() > 0;
  const digest = new RegExp(
    `file digest is ${sum.sha256}, expected 0{64}`,
    'u'
  );
  await refuses('another sum', sum, hasZip, digest, current);
  const signature = /Code signature .+ did not pass validation/iu;
  await refuses('changed', changed, hasZip, signature);
  await refuses('foreign', foreign, hasZip, signature);
  forget();
}

/** macOS decides by this rule whether an update is ours. */
function checkRule() {
  const rule = ruleOf(app);
  assertRequirement(rule, TEAM);
  const asks = `=${rule.replace(/^(?:# )?designated => /mu, '')}`;
  const verify = ['--verify', '--deep', '--strict', '-R', asks];
  check('rule', works('codesign', ...verify, wantedApp()));
}

async function installOld(name) {
  rmSync(app, { force: true, recursive: true });
  run('ditto', '-x', '-k', from.zip, '/Applications');
  assertInfo(readInfo(app), from.version);
  await assertSignatures(app, TEAM);
  check(name, works('spctl', '--assess', '--type', 'execute', app));
}

/** Everything here is there again after the update, or it was lost. */
async function fill(started) {
  // macOS can read the first page only a while after the start.
  const since = Date.now();
  const isThere = started.shows('^Start on this Mac$', 60);
  const seconds = ((Date.now() - since) / 1000).toFixed(1);
  check('start readable', isThere, `${seconds} s`);
  check('start 1', started.press('^Start on this Mac$'));
  check('start 2', started.shows('^Nothing planned today', 20));
  check('task 1', await started.tasks());
  check('task 2', started.click('^Add a task$'));
  run(hands, 'type', TASK);
  check('task 3', started.shows(`^${TASK}$`, 5));
  run(hands, 'key', RETURN);
  check('task 4', started.shows(`^${TASK}$`));
  check('setting 1', started.item(...REMINDER) === 'marked');
  check('setting 2', started.menu(...REMINDER));
  check('setting 3', started.item(...REMINDER) === 'plain');
  const session = await started.lumen();
  check('lumen 1', started.shows(LUMEN, 30));
  const { list, code } = await addRecord(session);
  check('record 1', list !== null, code);
  const version = await versionOf(session);
  check('engine 1', version === from.engine, version);
  const { project, code: made } = await addProject(session);
  check('project 1', project !== null, made);
  const second = await addRecord(session, project);
  check('project 2', second.list !== null, second.code);
  check('project 3', await hasRecord(session, second.list, project));
  // The first project doesn't have it, so it really is in the second one.
  check('project 4', !(await hasRecord(session, second.list)));
  const saved = await saveKey(session, KEY);
  check('key 1', saved === '200', saved);
  check('key 2', (await keyPlace(session)) === 'keychain');
  return { list, project, second: second.list };
}

async function hasAll(started, name, entries, now = to) {
  const { list, project, second } = entries;
  check(`${name} version`, versionNow() === now.version);
  // The app opens nothing of a person's after a start with anything more.
  const own = processesOf(program);
  check(`${name} process`, own.length === 1 && own[0].line === program);
  // It hears the menu only once it knows whether somebody is signed in.
  check(`${name} home`, started.shows('^Nothing planned today', 30));
  const isTask = (await started.tasks()) && started.shows(`^${TASK}$`);
  check(`${name} task`, isTask);
  check(`${name} setting`, started.item(...REMINDER) === 'plain');
  const session = await started.lumen();
  const isOwn = started.shows(LUMEN, 30);
  check(`${name} lumen`, isOwn && !started.shows('^Only samples for now$', 0));
  check(`${name} record`, await hasRecord(session, list));
  const version = await versionOf(session);
  check(`${name} engine version`, version === now.engine, version);
  const isThere = await hasRecord(session, second, project);
  check(`${name} second project`, project !== null && isThere);
  check(`${name} apart`, !(await hasRecord(session, second)));
  const later = await addRecord(session);
  const isKept = later.list !== null && (await hasRecord(session, later.list));
  check(`${name} new record`, isKept, later.code);
  const read = await readKey(session);
  check(`${name} key`, read === '200', read);
  check(`${name} engine`, processesOf(`${engineFile} start `).length === 1);
  check(`${name} question`, !isAsking());
  // Its updater did its work, so nobody is sent to the download page.
  check(`${name} notice`, !started.shows(NOTICE, 0));
  picture(`${now.version}-${name.replace(' ', '-')}`);
}

/** Every file is as in the allowed zip, and macOS takes it as ours. */
function isAsAllowed(name) {
  const same = works('diff', '-r', '--no-dereference', app, wantedApp());
  check(`${name} files`, same);
  check(`${name} signature`, works('codesign', '--verify', '--deep', app));
  check(`${name} apple`, works('spctl', '--assess', '--type', 'execute', app));
  // With it, macOS runs a read-only copy, which can't be updated again.
  const marks = run('xattr', app).split('\n');
  check(`${name} mark`, !marks.includes('com.apple.quarantine'));
}

/** The menu offers it only after macOS has found it to be ours. */
const downloads = async (started) =>
  Boolean(await until(300, () => started.item(...UPDATE_ITEM) === 'plain'));

async function isFromHere(name, server) {
  const isOurs = server.lists() > 1 && (await server.sentOnce());
  check(name, isOurs);
  if (isOurs) return;
  server.tell();
  throw new Error('The update came from somebody else');
}

/** What the older app left, before the new one opens it for the first time. */
const kept = () => join(folder, 'kept', from.version);

/**
 * "Later" changes nothing, and quitting installs without a word. Without
 * entries it is the first app, otherwise the one that updated itself before.
 */
async function byQuitting(before) {
  if (!before) await installOld('old 1');
  check('old 2', versionNow() === from.version);
  checkRule();
  const server = offering();
  forgetAnswers();
  const started = await Started.open();
  const entries = before ?? (await fill(started));
  check('found 1', await downloads(started));
  check('found 2', versionNow() === from.version);
  const noted = readFileSync(join(support, 'updates'), 'utf8');
  check('found 3', noted.trim().split('\n').at(-1) === to.version);
  // It came from here and not from the public address.
  await isFromHere('found 4', server);
  check('later 1', await started.comesBack());
  picture(`${to.version}-question`);
  check('later 2', started.press('^Later$') && (await started.gone(QUESTION)));
  await sleep(3000);
  check('later 3', started.isRunning && versionNow() === from.version);
  await started.quit();
  const isNew = () => versionNow() === to.version && !isInstalling();
  check('quit 1', Boolean(await until(300, isNew)));
  await sleep(3000);
  // Only "Restart Now" opens it again.
  check('quit 2', processesOf(program).length === 0);
  run('ditto', support, kept());
  isAsAllowed('quit');
  const updated = await Started.open();
  await hasAll(updated, 'after quitting', entries);
  await updated.quit();
  server.tell();
  return entries;
}

/** Staying keeps everything open, and "Restart to Update" opens the new one. */
async function byRestarting(entries) {
  // Nobody goes back to the older app with what the new one has opened.
  rmSync(support, { recursive: true });
  run('ditto', kept(), support);
  await installOld('old 3');
  const server = offering();
  forgetAnswers();
  const started = await Started.open();
  check('old 4', started.shows('^Nothing planned today', 30));
  const session = await started.lumen();
  check('old 5', started.shows(LUMEN, 30));
  check('found 5', await downloads(started));
  await isFromHere('found 6', server);
  const answer = await longAnswer(session);
  check('stay 1', answer.passed, answer.code);
  check('stay 2', await started.comesBack());
  check('stay 3', started.press('^Restart Now$'));
  check('stay 4', started.shows('^Lumen is still working'));
  picture(`${to.version}-stay`);
  check('stay 5', started.press('^Go back$'));
  await sleep(5000);
  check('stay 6', started.isRunning && versionNow() === from.version);
  check('stay 7', Boolean(await sessionNow()));
  await answer.end();

  const since = Date.now();
  const seconds = () => (Date.now() - since) / 1000;
  check('restart 1', started.menu(...UPDATE_ITEM));
  const nobody = () => processesOf(engineFile).length === 0;
  check('restart 2', Boolean(await until(10, nobody)));
  const engine = seconds();
  const isGone = await until(20, () => !started.isRunning);
  // With five more seconds, the app had to end without its installer.
  const rest = seconds() - engine;
  const word = `${engine.toFixed(1)} and ${rest.toFixed(1)}`;
  check('restart 3', isGone && rest < 4.5, word);
  const pid = await until(300, () => processesOf(program)[0]?.pid);
  check('restart 4', Boolean(pid), `${seconds().toFixed(1)}`);
  if (!pid) throw new Error('The installer did not open the app');
  const updated = new Started(pid);
  await hasAll(updated, 'after restarting', entries);
  isAsAllowed('restart');
  await updated.quit();
  server.tell();
}

async function main() {
  for (const name of ['shown', 'wanted', 'kept'])
    mkdirSync(join(folder, name), { recursive: true });
  const source = join(import.meta.dirname, 'hands.swift');
  run('swiftc', '-O', source, '-o', hands);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  for (const path of [app, support])
    if (existsSync(path)) throw new Error('The app was here before');
  await checkFiles();
  // Before the name is changed on this Mac.
  const addresses = publicAddresses();
  hear('addresses', addresses.join(' '));
  await startServer();
  await prove(addresses);
  newKeychain();
  await refusals();
  let entries;
  for (const next of versions.slice(1)) {
    to = next;
    part = `${from.version} to ${to.version}`;
    entries = await byQuitting(entries);
    await byRestarting(entries);
    check('this part is over', true);
    from = next;
  }
  part = 'after';
  check('the public addresses are still closed', isClosed());
}

// An error names commands, files and what they said. The log gets its line.
const stopped = new Promise((_, reject) => {
  process.on('uncaughtException', reject);
  setTimeout(reject, MINUTES * 60_000, new Error('This took too long'));
});
await Promise.race([main(), stopped]).then(
  () => check('end', true),
  (error) => {
    picture('end');
    const line = /update-check\.mjs:(\d+)/u.exec(error?.stack ?? '')?.[1];
    check('end', false, `after ${last}, line ${line ?? 'unknown'}`);
  }
);
for (const { pid } of processesOf(join(app, 'Contents')))
  works('kill', '-KILL', String(pid));
process.exit(failed ? 1 : 0);

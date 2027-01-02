// Usage: feed.mjs VERSION LIST RELEASE_FOLDER CERTIFICATE KEY LOG PID NAMES, as root
// Answers for the website to this Mac only, so that an installed version finds
// the signed one where it always looks. It knows one list and one zip, and those
// of Nightly if they lie beside them. Only root
// may use this port on the addresses of the Mac itself, so it starts as root and
// gives that up before it answers anybody. It also says which address the name
// has, at the port in the file NAMES: this Mac, and nothing about HTTPS. LOG.trace
// says every question and how each answer ended. While there is a file LOG.slow,
// the second half of a zip takes longer than any trial.
import { createSocket } from 'node:dgram';
import { getServers } from 'node:dns';
import {
  appendFileSync,
  createReadStream,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:https';
import { isIPv6 } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { FEED, UPDATE } from '../desktop-nightly/release-files.mjs';
import { LISTS, PUBLIC } from './contract.mjs';

const HOST = new URL(PUBLIC.releases).hostname;
const ROOT = new URL(PUBLIC.releases).pathname;
/** Nightly for the switch between both, if the release folder has this folder. */
export const NIGHTLY = 'nightly';
const NIGHTLY_FILES = {
  '/desktop/nightly/latest.json': 'latest.json',
  '/desktop/nightly/1.1.26123103/Tuturuuu-Nightly-macos-arm64.zip':
    'Tuturuuu-Nightly-macos-arm64.zip',
};
/** Asks as the app does, but is not the app. */
export const PROBE = 'probe';
/** The list that the other versions read. It has to be missing here. */
export const OTHER_LIST = 'other-list';

export const isHere = (address) =>
  ['127.0.0.1', '::1'].includes(String(address).replace(/^::ffff:/u, ''));

/** The file of the release folder behind an address, or null. */
export function fileFor({ version, list }, method, host, address) {
  if (!['GET', 'HEAD'].includes(method) || host !== HOST) return null;
  // The app may ask with words behind the address, such as its version.
  const [path] = String(address).split('?');
  if (path === `${ROOT}${list}`) return FEED;
  if (path === `${ROOT}${version}/${UPDATE}`) return UPDATE;
  if (Object.hasOwn(NIGHTLY_FILES, path))
    return `${NIGHTLY}/${NIGHTLY_FILES[path]}`;
  return null;
}

/** Some bytes each second, so that the app goes on waiting for the rest. */
async function* slowly(source, size) {
  let sent = 0;
  for await (const chunk of source) {
    sent += chunk.length;
    if (sent > size / 2) await sleep(1000);
    yield chunk;
  }
}

/** Notes a file only once a GET has got all of it. `trace` hears all of it. */
export function answerFrom(
  release,
  folder,
  note,
  trace = () => {},
  isSlow = () => false
) {
  return (request, response) => {
    const { method, url, headers, socket } = request;
    if (!isHere(socket.remoteAddress)) return socket.destroy();
    const known = fileFor(release, method, headers.host, url);
    const isMissing =
      known?.startsWith(`${NIGHTLY}/`) && !existsSync(join(folder, known));
    const file = isMissing ? null : known;
    if (!file) {
      const isList = Object.values(LISTS).some(
        (list) => String(url).split('?')[0] === `${ROOT}${list}`
      );
      note(isList ? OTHER_LIST : 'other');
      trace(`${method} ${isList ? OTHER_LIST : 'other'} missing`);
      return response.writeHead(404).end();
    }
    const path = join(folder, file);
    let bytes = 0;
    trace(`${method} ${file} begins`);
    response.on('close', () =>
      trace(
        `${method} ${file} ${response.writableFinished ? 'ends' : 'breaks off'} after ${bytes} bytes`
      )
    );
    const size = statSync(path).size;
    response.writeHead(200, {
      'content-type': file.endsWith('.json')
        ? 'application/json'
        : 'application/zip',
      'content-length': size,
      'cache-control': 'no-store',
    });
    if (method === 'HEAD') return response.end();
    const isProbe = String(url).endsWith(`?${PROBE}`);
    response.on('finish', () => note(isProbe ? PROBE : file));
    const whole = createReadStream(path);
    const body =
      file === UPDATE && isSlow() ? Readable.from(slowly(whole, size)) : whole;
    whole.on('error', () => response.destroy());
    response.on('close', () => body.destroy());
    return body
      .on('data', (chunk) => {
        bytes += chunk.length;
      })
      .on('error', () => response.destroy())
      .pipe(response);
  };
}

/**
 * The answer for the name of the website, and for `ready-N` below it, which
 * show whether macOS asks here: this Mac, and no record of another type.
 * Null for any other name.
 */
export function nameAnswer(query) {
  const labels = [];
  let at = 12;
  while (query[at]) {
    labels.push(query.toString('latin1', at + 1, at + 1 + query[at]));
    at += query[at] + 1;
  }
  const type = query.readUInt16BE(at + 1);
  const name = labels.join('.').toLowerCase();
  if (name.replace(/^ready-\d+\./u, '') !== HOST) return null;
  const data = { 1: [127, 0, 0, 1], 28: [...Array(15).fill(0), 1] }[type];
  const head = Buffer.alloc(12);
  query.copy(head, 0, 0, 2);
  head.writeUInt16BE(0x8580, 2);
  head.writeUInt16BE(1, 4);
  head.writeUInt16BE(data ? 1 : 0, 6);
  // The name of the question, the type, the class, five seconds, the address.
  const answer = data
    ? [0xc0, 12, 0, type, 0, 1, 0, 0, 0, 5, 0, data.length, ...data]
    : [];
  return Buffer.concat([head, query.subarray(12, at + 5), Buffer.from(answer)]);
}

/** Other names below it go where this Mac asked before. */
function passOn(query, answer) {
  const usual = getServers().find((one) => !one.includes(']'));
  if (!usual) return;
  const socket = createSocket(isIPv6(usual) ? 'udp6' : 'udp4');
  const end = setTimeout(() => socket.close(), 5000);
  socket.on('error', () => {});
  socket.once('message', (reply) => {
    clearTimeout(end);
    socket.close();
    answer(reply);
  });
  socket.send(query, 53, usual);
}

/** The type of a question: 1 and 28 are plain addresses, 65 is HTTPS. */
const typeOf = (query, reply) =>
  `name type ${query.readUInt16BE(query.indexOf(0, 12) + 1)} ${reply ? `answered with ${reply.readUInt16BE(6)}` : 'passed on'}`;

const answerNames = (trace) =>
  new Promise((resolve, reject) => {
    const names = createSocket('udp4');
    names.on('message', (query, { address, port }) => {
      const send = (reply) => names.send(reply, port, address);
      try {
        const reply = nameAnswer(query);
        trace(typeOf(query, reply));
        if (reply) send(reply);
        else passOn(query, send);
      } catch {
        // This was no question for a name.
      }
    });
    names.once('error', reject);
    names.bind(0, '127.0.0.1', () => {
      // A reply that does not arrive is asked for again.
      names.on('error', () => {});
      resolve(names.address().port);
    });
  });

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [version, list, folder, certificate, key, log, pid, names] =
    process.argv.slice(2);
  const [uid, gid] = [process.env.SUDO_UID, process.env.SUDO_GID].map(Number);
  if (
    !names ||
    !Object.values(LISTS).includes(list) ||
    !(uid > 0) ||
    !(gid > 0)
  )
    throw new Error('A version, a list, a folder, five files and sudo');
  const files = { cert: readFileSync(certificate), key: readFileSync(key) };
  const trace = (line) => appendFileSync(`${log}.trace`, `${line}\n`);
  const answer = answerFrom(
    { version, list },
    folder,
    (word) => appendFileSync(log, `${word}\n`),
    trace,
    () => existsSync(`${log}.slow`)
  );
  await Promise.all(
    ['127.0.0.1', '::1'].map(
      (address) =>
        new Promise((resolve, reject) => {
          createServer(files, answer)
            .on('error', reject)
            .listen(443, address, resolve);
        })
    )
  );
  process.setgroups([gid]);
  process.setgid(gid);
  process.setuid(uid);
  if (process.getuid() !== uid || process.geteuid() !== uid)
    throw new Error('It is still root');
  writeFileSync(names, String(await answerNames(trace)), { flag: 'wx' });
  writeFileSync(pid, String(process.pid), { flag: 'wx' });
}

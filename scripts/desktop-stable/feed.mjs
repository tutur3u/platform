// Usage: feed.mjs VERSION LIST RELEASE_FOLDER CERTIFICATE KEY LOG PID, as root
// Answers for the website to this Mac only, so that an installed version finds
// the signed one where it always looks. It knows one list and one zip. Only root
// may use this port on the addresses of the Mac itself, so it starts as root and
// gives that up before it answers anybody.
import {
  appendFileSync,
  createReadStream,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FEED, UPDATE } from '../desktop-nightly/release-files.mjs';
import { LISTS, PUBLIC } from './contract.mjs';

const HOST = new URL(PUBLIC.releases).hostname;
const ROOT = new URL(PUBLIC.releases).pathname;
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
  return null;
}

/** Notes a file only once a GET has got all of it. */
export function answerFrom(release, folder, note) {
  return (request, response) => {
    const { method, url, headers, socket } = request;
    if (!isHere(socket.remoteAddress)) return socket.destroy();
    const file = fileFor(release, method, headers.host, url);
    if (!file) {
      const isList = Object.values(LISTS).some(
        (list) => String(url).split('?')[0] === `${ROOT}${list}`
      );
      note(isList ? OTHER_LIST : 'other');
      return response.writeHead(404).end();
    }
    const path = join(folder, file);
    response.writeHead(200, {
      'content-type': file === FEED ? 'application/json' : 'application/zip',
      'content-length': statSync(path).size,
      'cache-control': 'no-store',
    });
    if (method === 'HEAD') return response.end();
    const isProbe = String(url).endsWith(`?${PROBE}`);
    response.on('finish', () => note(isProbe ? PROBE : file));
    return createReadStream(path)
      .on('error', () => response.destroy())
      .pipe(response);
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [version, list, folder, certificate, key, log, pid] =
    process.argv.slice(2);
  const [uid, gid] = [process.env.SUDO_UID, process.env.SUDO_GID].map(Number);
  if (!pid || !Object.values(LISTS).includes(list) || !(uid > 0) || !(gid > 0))
    throw new Error('A version, a list, a folder, four files and sudo');
  const files = { cert: readFileSync(certificate), key: readFileSync(key) };
  const answer = answerFrom({ version, list }, folder, (word) =>
    appendFileSync(log, `${word}\n`)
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
  writeFileSync(pid, String(process.pid), { flag: 'wx' });
}

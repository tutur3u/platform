import { existsSync } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { LumenError } from '../errors';

/** Folders that hold nearly everything of a person, from the home folder on, and what people call them. In the last one a Mac shows every disk. */
const LARGE: readonly (readonly [place: string, name: string])[] = [
  ['Documents', 'Documents'], ['Desktop', 'Desktop'], ['Downloads', 'Downloads'], ['Library', 'Library'],
  ['Library/Mobile Documents', 'iCloud'], ['Library/Mobile Documents/com~apple~CloudDocs', 'iCloud Drive'],
  ['/Volumes', 'Volumes'],
];
/** Where a Mac shows the disk with the person's files a second time. */
const DATA = '/System/Volumes/Data';

/**
 * A path as a person may write it, whole. A Mac and Windows can copy it in quotes. No whole path starts with one, so only
 * a pair around all of it goes, and quotes in a name stay.
 */
export function written(given: string) {
  const [, quote, inside] = /^(['"])(.+)\1$/s.exec(given) ?? [];
  const path = (inside ?? given).replace(/^~(?=$|[\\/])/, homedir());
  // Between single quotes a ' of the name can stand as '\'', as a terminal needs it. A folder that is really called so comes first.
  return quote === "'" && path.includes(`'\\''`) && !existsSync(path) ? path.replaceAll(`'\\''`, "'") : path;
}

interface Mark { dev: bigint; ino: bigint }
/** Which folder it is, however its path is written: small letters, a link on the way, or a second path. Some disks have no numbers. */
const marked = (look: Promise<Mark>) => look.then(({ dev, ino }) => ino ? `${dev} ${ino}` : null, () => null);
/** A link is not the folder it leads to. */
const markOf = (path: string) => marked(lstat(path, { bigint: true }));

/** The folder and all that it is in, by both of its paths on a Mac. */
async function around(path: string) {
  const real = await realpath(path).catch(() => resolve(path));
  const up = (from: string) => { const all = [from]; for (let at = from; dirname(at) !== at;) all.push(at = dirname(at)); return all; };
  const places = [...up(real), ...(process.platform === 'darwin' ? up(join(DATA, real)) : [])];
  return new Set((await Promise.all(places.map((place) => marked(stat(place, { bigint: true }))))).filter((mark) => mark !== null));
}

/** The folder itself is compared here, after its path was: the whole disk, the home folder and Lumen's own data stay out under every path. */
export async function checkPlace(path: string, dataDir: string) {
  const mark = await markOf(path);
  if (!mark) return;
  if ((await around(homedir())).has(mark)) throw new LumenError('mind_folder_wide');
  const own = await markOf(await realpath(dataDir).catch(() => resolve(dataDir)));
  if ((await around(dataDir)).has(mark) || (own && (await around(path)).has(own))) throw new LumenError('mind_folder_own');
}

/** A folder that holds nearly everything of a person, or a whole disk beside that of the system: its name and usual path. Null for any other. */
export async function largeFolder(given: string): Promise<{ name: string; path: string } | null> {
  const path = resolve(written(given));
  const last = basename(path).normalize('NFC').toLowerCase();
  const mark = await markOf(path);
  for (const [place, name] of LARGE) {
    const usual = resolve(homedir(), place);
    // Only one that is called the same can be it, so no other is looked at.
    if (path === usual || (mark && basename(usual).toLowerCase() === last && mark === await markOf(usual))) return { name, path: usual };
  }
  // The disk with the home folder is refused, so nobody is asked about it.
  if (!mark || (await around(homedir())).has(mark)) return null;
  // One that the system does not open has no real path, and can be a whole disk all the same. Why it cannot be read is said when it is connected.
  const real = await realpath(path).catch(() => path);
  const [here, above] = await Promise.all([path, dirname(real)].map((at, up) => (up ? stat : lstat)(at).catch(() => null)));
  return here?.isDirectory() && dirname(real) !== real && here.dev !== above?.dev ? { name: basename(real), path: real } : null;
}

const ASK_MS = 5_000;
const PACKAGE = `ObjC.import('AppKit');
function run([path]) { return $.NSWorkspace.sharedWorkspace.isFilePackageAtPath($(path)) ? 'yes' : 'no'; }`;
/** Whether a folder is one file to a person, as an app, a photo library or some documents are. Only the Mac itself knows all kinds of them. */
export async function isPackage(path: string) {
  if (process.platform !== 'darwin' || !extname(path)) return false;
  const child = Bun.spawn(['/usr/bin/osascript', '-l', 'JavaScript', '-e', PACKAGE, path], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: ASK_MS });
  const answer = await new Response(child.stdout).text();
  return await child.exited === 0 && answer.trim() === 'yes';
}

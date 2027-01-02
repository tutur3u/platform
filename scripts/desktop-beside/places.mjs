// Which file, folder or keychain entry belongs to which app, and what changed
// between two looks. It changes nothing, so the tests run it on made-up folders.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { basename, join } from 'node:path';

export const STABLE = 'stable';
export const CANARY = 'canary';
/** It has the name of Tuturuuu, but neither app is known to make it. */
export const UNKNOWN = 'unknown';

const NAMES = {
  'Tuturuuu Desktop': STABLE,
  'com.tuturuuu.desktop': STABLE,
  Tuturuuu: STABLE,
  'Tuturuuu Canary': CANARY,
  'Tuturuuu (Canary)': CANARY,
  'com.tuturuuu.desktop.canary': CANARY,
};
const OURS = /tutur/iu;
/** What macOS and Electron put behind the name of an app. */
const ENDINGS = [
  /^(?:\.[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})?\.plist$/u,
  /^\.(?:savedState|binarycookies|ShipIt|sfl\d|engine)$/u,
  /^ (?:Safe Storage|Key)$/u,
];

/**
 * The owner of one name, or null when it has nothing to do with Tuturuuu. The
 * ID of Canary starts with the ID of Stable, so what follows a name has to be
 * known too. Otherwise a file of Canary could count as one of Stable.
 */
export function ownerOf(name) {
  if (!OURS.test(name)) return null;
  const owner = Object.keys(NAMES).find(
    (one) =>
      name === one ||
      (name.startsWith(one) &&
        ENDINGS.some((ending) => ending.test(name.slice(one.length))))
  );
  return owner ? NAMES[owner] : UNKNOWN;
}

/** Where macOS and Electron keep things of an app, below the Library. */
export const PARENTS = [
  'Application Support',
  'Caches',
  'Cookies',
  'HTTPStorages',
  'LaunchAgents',
  'Logs',
  'Logs/DiagnosticReports',
  'Preferences',
  'Preferences/ByHost',
  'Saved Application State',
  'WebKit',
];

/** Only `there is no such folder` counts as empty. */
function namesIn(folder) {
  try {
    return readdirSync(folder);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

/** Every place with our name, as `{ owner, path }`, with `path` below `library`. */
export const placesIn = (library) =>
  PARENTS.flatMap((parent) =>
    namesIn(join(library, parent)).map((name) => ({
      owner: ownerOf(name),
      path: join(parent, name),
    }))
  ).filter(({ owner }) => owner);

/** Where programs keep things outside the Library, below the home folder. */
export const HOME_PARENTS = ['', '.config', '.local', '.local/share'];
/**
 * Every name in these places and in the ones above, as a path below `home`,
 * whoever it belongs to.
 */
export const namesBelow = (home) =>
  [
    ...HOME_PARENTS,
    ...PARENTS.map((parent) => join('Library', parent)),
  ].flatMap((folder) =>
    namesIn(join(home, folder)).map((name) => join(folder, name))
  );

/** Such as `~/.lumen`, `~/.local/share/lumen-desktop` and `Lumen Preview 1`. */
export const isOfLumen = (path) => /^\.?lumen/iu.test(basename(path));
/** It has our name, but is not in the Library, where the looks compare. */
export const isOursOutside = (path) =>
  ownerOf(basename(path)) !== null && !path.startsWith('Library/');

const sumOf = (data) => createHash('sha256').update(data).digest('hex');

/** One line for each file, folder and link below `path`, by its place. */
export function linesOf(base, path, lines = new Map()) {
  const full = join(base, path);
  const state = lstatSync(full);
  const mode = state.mode.toString(8);
  if (state.isDirectory()) {
    lines.set(path, `folder ${mode}`);
    for (const name of readdirSync(full))
      linesOf(base, join(path, name), lines);
  } else if (state.isSymbolicLink())
    lines.set(path, `link ${readlinkSync(full)}`);
  else if (state.isFile())
    lines.set(
      path,
      `file ${mode} ${state.size} ${state.mtimeMs} ${sumOf(readFileSync(full))}`
    );
  else lines.set(path, `other ${mode}`);
  return lines;
}

/**
 * The entries of a keychain from `security dump-keychain`, which shows their
 * names and dates and never what they hold. Entries of one service can have
 * different accounts, so both are in the name.
 */
export function entriesIn(dump) {
  return dump
    .split(/^(?=keychain: )/mu)
    .map((block) => {
      const names = ['svce', 'acct', 'labl'].map(
        (key) => new RegExp(`"${key}"<blob>="([^"]*)"`, 'u').exec(block)?.[1]
      );
      const label = /^ {4}0x00000007 <blob>="([^"]*)"/mu.exec(block)?.[1];
      const owners = [...names, label]
        .filter(Boolean)
        .map(ownerOf)
        .filter(Boolean);
      if (!owners.length) return null;
      const isOne = owners.every((owner) => owner === owners[0]);
      return {
        owner: isOne ? owners[0] : UNKNOWN,
        name: `keychain entry ${names[0] ?? label} / ${names[1] ?? ''}`,
        sum: sumOf(block),
      };
    })
    .filter(Boolean);
}

/**
 * All of the lines for these places and entries. Two entries can still have one
 * name, so its line has the sums of both.
 */
export function linesOfAll(library, all) {
  const lines = new Map();
  const sums = Map.groupBy(
    all.filter(({ path }) => !path),
    ({ name }) => name
  );
  for (const [name, entries] of sums)
    lines.set(
      name,
      entries
        .map(({ sum }) => sum)
        .sort()
        .join(' ')
    );
  for (const { path } of all) if (path) linesOf(library, path, lines);
  return lines;
}

/** What is another one now, as `changed PATH`, `new PATH` or `missing PATH`. */
export function changesIn(before, after) {
  const changes = [];
  for (const [path, line] of before) {
    if (!after.has(path)) changes.push(`missing ${path}`);
    else if (after.get(path) !== line) changes.push(`changed ${path}`);
  }
  for (const path of after.keys())
    if (!before.has(path)) changes.push(`new ${path}`);
  return changes.sort();
}

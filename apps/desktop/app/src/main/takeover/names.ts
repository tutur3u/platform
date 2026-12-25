/**
 * What a copy does with each name in a data folder of Lumen or in the folder of
 * one of its projects.
 *
 * `copied`: it is the person's, or took long to download. `left`: it belongs to
 * the old place or opens only there. `voice`: recordings, whose key belongs to
 * the old place. `half`: hidden or not finished.
 */
export type Treatment =
  | 'database'
  | 'projects'
  | 'copied'
  | 'left'
  | 'voice'
  | 'half';

const COPIED = [
  ...['raw', 'uploads', 'sample-packs', 'models', 'runtimes'],
  ...['model-catalog.json', 'preferences.json'],
];
const LEFT = [
  // Saved keys, and what is known about them.
  ...['secrets.json', 'key-slots.json', 'key-generations.json'],
  ...['key-removals.json', 'key-allowed.json', 'audit-signing.pem'],
  // Only true for the old place, or only while Lumen runs.
  ...['folders.json', 'logs.db', 'backups', 'desktop-darwin.json'],
  ...['desktop-linux.json', 'desktop-win32.json', 'desktop.ico'],
  ...['copied.json', 'versions.json', 'session-token', 'open.html'],
  ...['copying.json', 'lumen.pid', 'lumen.instance.lock'],
  ...['deleted-projects.json', 'in-use.json'],
  ...['lumen.instance.lock.clear', 'desktop.lock', 'voice-key.guard'],
];
/** Locks, and what SQLite keeps beside a database. */
const PASSING =
  /^(?:lumen|logs)\.db-(?:wal|shm|journal)$|\.(?:lock|guard)(?:-journal)?$/;
/** What macOS puts into a folder by itself. */
export const OF_MACOS = /^(?:\.DS_Store|\._.*|\.localized|Icon\r)$/;
const HALF = /^\.|\.(?:clear|tmp|new|part)$/;

/** Undefined: nobody knows this name, so it stays behind and is counted. */
export function treatmentOf(name: string): Treatment | undefined {
  if (name === 'lumen.db') return 'database';
  if (name === 'projects' || name === 'voice') return name;
  if (COPIED.includes(name)) return 'copied';
  if (LEFT.includes(name) || PASSING.test(name)) return 'left';
  return HALF.test(name) ? 'half' : undefined;
}

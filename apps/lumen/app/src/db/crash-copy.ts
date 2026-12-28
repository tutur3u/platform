import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { LumenError } from '../errors';

const made = new Set<string>();
const names = ['lumen.db', 'lumen.db-wal'];
const privateDir = (path: string) => {
  const info = lstatSync(path, { bigint: true });
  if (!info.isDirectory() || (process.getuid && (Number(info.uid) !== process.getuid() || (Number(info.mode) & 0o077)))) throw new Error('Unsafe recovery directory');
  return [info.dev, info.ino].join('/');
};

function fileId(path: string) {
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || Number(info.nlink) !== 1 || (process.getuid &&
      (Number(info.uid) !== process.getuid() || (Number(info.mode) & 0o777) !== 0o600))) throw new Error('Unsafe recovery file');
  return [info.dev, info.ino, info.size, info.ctimeNs].join('/');
}

function syncDirectory(path: string) {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

type Write = (fd: number, buffer: Buffer, offset: number, size: number) => number;
function copy(source: string, target: string, write: Write) {
  const input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(input);
    if (!info.isFile() || info.nlink !== 1) throw new Error('Invalid recovery source');
    const output = openSync(target, 'wx', 0o600);
    try {
      const buffer = Buffer.alloc(65536);
      for (let left = info.size; left > 0;) {
        const n = readSync(input, buffer, 0, Math.min(left, buffer.length), null);
        if (!n || write(output, buffer, 0, n) !== n) throw new Error('Short recovery copy');
        left -= n;
      }
      fsyncSync(output);
      const saved = fstatSync(output, { bigint: true });
      const id = [saved.dev, saved.ino, saved.size, saved.ctimeNs].join('/');
      if (Number(saved.size) !== info.size || fileId(target) !== id) throw new Error('Changed recovery file');
      return id;
    } finally { closeSync(output); }
  } finally { closeSync(input); }
}

// Rotate only completed pairs from previous starts. Never recurse into unknown contents.
export function rotateCrashCopies(home: string) {
  const root = join(home, 'crash-copies');
  try {
    const owner = privateDir(root);
    const pairs = readdirSync(root).filter(name => /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-zA-Z0-9]{6}$/.test(name))
      .sort().reverse().flatMap(name => {
        const dir = join(root, name);
        try {
          const id = privateDir(dir);
          if (readdirSync(dir).length !== 2) return [];
          return [{ dir, id, files: names.map(file => fileId(join(dir, file))) }];
        } catch { return []; }
      });
    for (const { dir, id, files } of pairs.slice(3)) if (!made.has(dir)) {
      if (privateDir(root) !== owner || privateDir(dir) !== id ||
          names.some((name, i) => fileId(join(dir, name)) !== files[i])) continue;
      for (const [i, name] of names.entries()) {
        if (privateDir(root) !== owner || privateDir(dir) !== id || fileId(join(dir, name)) !== files[i]) return;
        unlinkSync(join(dir, name));
      }
      if (privateDir(root) === owner && privateDir(dir) === id) rmdirSync(dir);
    }
    if (pairs.length) syncDirectory(root);
  } catch { /* Keep extra copies if we cannot safely rotate them. */ }
}

export function keepCrashCopy(path: string, unchanged: () => boolean, write: Write = writeSync) {
  const home = dirname(path), root = join(home, 'crash-copies');
  let stage: string | undefined, owner: string | undefined, id: string | undefined;
  const same = () => !!stage && owner === privateDir(root) && id === privateDir(stage);
  try {
    if (!lstatSync(root, { throwIfNoEntry: false })) mkdirSync(root, { mode: 0o700 });
    owner = privateDir(root);
    stage = mkdtempSync(join(root, '.pending-'));
    id = privateDir(stage);
    const files = names.map(name => {
      if (!same() || !unchanged()) throw new Error('Changed recovery folder');
      return copy(join(home, name), join(stage!, name), write);
    });
    syncDirectory(stage);
    if (!unchanged() || !same() || names.some((name, i) => fileId(join(stage!, name)) !== files[i])) throw new Error('Recovery source changed');
    const saved = join(root, new Date().toISOString().replaceAll(':', '-') + '-' + stage.slice(-6));
    if (lstatSync(saved, { throwIfNoEntry: false })) throw new Error('Existing recovery copy');
    renameSync(stage, saved);
    stage = undefined;
    if (owner !== privateDir(root) || id !== privateDir(saved) ||
        names.some((name, i) => fileId(join(saved, name)) !== files[i])) throw new Error('Recovery copy changed');
    made.add(saved);
    syncDirectory(root);
    syncDirectory(home);
    return basename(saved);
  } catch {
    try {
      if (stage && same()) {
        for (const name of names) if (same() && lstatSync(join(stage, name), { throwIfNoEntry: false })) unlinkSync(join(stage, name));
        if (same()) rmdirSync(stage);
      }
    } catch { /* Preserve a changed staging directory. */ }
    throw new LumenError('recovery_copy_failed', 507, 'Cannot keep a private copy of lumen.db and lumen.db-wal. Check free space and permissions before trying again.');
  }
}

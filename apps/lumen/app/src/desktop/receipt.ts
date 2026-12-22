import { createHash } from 'node:crypto';
import { dlopen, ptr } from 'bun:ffi';
import {
  closeSync, fstatSync, linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { LumenError } from '../errors';
import { errorCode, openPlain } from '../secrets/plain-file';
import type { Launch } from './entries';

export type Receipt = {
  target: string;
  hash: string;
  iconHash?: string;
  spec: Launch;
  registered: boolean;
  previousRegistration?: Launch;
};

export const conflict = () => new LumenError('desktop_conflict', 409,
  'A launcher or installation record already exists or has changed. Lumen left it in place.');

export function exists(path: string) {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

export function validSpec(spec: Launch) {
  return spec && typeof spec.keychainOff === 'boolean' && Number.isInteger(spec.port) &&
    spec.port >= 0 && spec.port <= 65535 && [spec.home, spec.bun, spec.repo].every(
      path => typeof path === 'string' && isAbsolute(path) && !/[\r\n\0]/.test(path));
}

/** A descriptor for a file or folder, or undefined where folders cannot be opened. Links and sockets are refused. */
function opened(path: string) {
  try {
    return openPlain(path);
  } catch (error) {
    const code = errorCode(error) ?? '';
    if (['ELOOP', 'EOPNOTSUPP', 'ENOTSUP', 'ENXIO'].includes(code)) throw conflict();
    if (['EISDIR', 'EPERM', 'EACCES'].includes(code) && lstatSync(path).isDirectory()) return undefined;
    throw error;
  }
}

// Include the whole bundle, refusing links and extra files. Bound the work
// even when a different app or an unrelated directory occupies this path.
export function digest(path: string, budget = { entries: 512, bytes: 64 * 1024 * 1024 }): string {
  const hash = createHash('sha256');
  const file = opened(path);
  try {
    // Windows opens no folders, so there the path itself is looked at.
    const stat = file === undefined ? lstatSync(path) : fstatSync(file);
    if (--budget.entries < 0 || (budget.bytes -= stat.size) < 0) throw conflict();
    if (stat.isFile() && file !== undefined) return hash.update('file:').update(readFileSync(file)).digest('hex');
    if (!stat.isDirectory()) throw conflict();
  } finally {
    // Closed before the folder's entries are read, so a deep tree never holds many open.
    if (file !== undefined) closeSync(file);
  }
  hash.update('dir:');
  for (const name of readdirSync(path).sort()) hash.update(JSON.stringify([name, digest(join(path, name), budget)]));
  return hash.digest('hex');
}

export function verify(path: string, hash: string | undefined) {
  if (exists(path) && (!hash || digest(path) !== hash)) throw conflict();
}

const checksum = (receipt: Receipt) => createHash('sha256').update(JSON.stringify(receipt)).digest('hex');

function canonicalSpec({ repo, bun, home, port, keychainOff }: Launch) {
  return { repo, bun, home, port, keychainOff };
}

function canonicalReceipt({ target, hash, iconHash, spec, registered, previousRegistration }: Receipt) {
  return {
    target, hash, iconHash, spec: canonicalSpec(spec), registered,
    previousRegistration: previousRegistration && canonicalSpec(previousRegistration),
  };
}

export function readReceipt(record: string, target: string, spec: Launch, windows: boolean) {
  let file: number | undefined;
  try {
    file = opened(record);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  if (file === undefined) throw conflict();
  let raw: string;
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) throw conflict();
    raw = readFileSync(file, 'utf8');
  } finally {
    closeSync(file);
  }
  let receipt: Receipt & { checksum?: string };
  try { receipt = JSON.parse(raw); } catch { throw conflict(); }
  const hash = (value: string | undefined) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (!receipt || receipt.target !== target || !validSpec(receipt.spec) ||
      receipt.spec.home !== spec.home || receipt.spec.repo !== spec.repo ||
      typeof receipt.registered !== 'boolean' || !hash(receipt.hash) ||
      (windows ? !hash(receipt.iconHash) : receipt.iconHash !== undefined)) throw conflict();
  const { checksum: saved, ...data } = receipt;
  const previous = data.previousRegistration;
  if (previous !== undefined && (!windows || data.registered || saved === undefined ||
      !validSpec(previous) || previous.home !== spec.home || previous.repo !== spec.repo)) throw conflict();
  // Accept the original compact receipt format, including its exact field set.
  const expected = saved === undefined ? JSON.stringify(canonicalReceipt(data)) : encodeReceipt(data);
  if (raw !== expected) throw conflict();
  return { receipt: data, recordHash: createHash('sha256').update('file:').update(raw).digest('hex') };
}

export function encodeReceipt(receipt: Receipt) {
  const data = canonicalReceipt(receipt);
  return JSON.stringify({ ...data, checksum: checksum(data) });
}

// rename(2) may replace an unrelated empty directory. macOS supplies an
// exclusive rename for bundles. The other platforms publish only files.
function publish(source: string, target: string) {
  if (lstatSync(source).isFile()) return linkSync(source, target);
  if (process.platform !== 'darwin') {
    if (exists(target)) throw conflict();
    return renameSync(source, target);
  }
  const libc = dlopen('/usr/lib/libSystem.B.dylib', {
    renamex_np: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
  });
  try {
    const from = Buffer.from(source + '\0'), to = Buffer.from(target + '\0');
    if (libc.symbols.renamex_np(ptr(from), ptr(to), 4 /* RENAME_EXCL */) !== 0) throw conflict();
  } finally { libc.close(); }
}

export type Replacement = { path: string; previous?: string; staged: string };

// All replacements have been built before the first move. Backups stay on
// their original volumes until the complete set, including the receipt, exists.
export function replaceFiles(files: Replacement[]) {
  const undo: (() => void)[] = [];
  const backups: string[] = [];
  try {
    for (const { path, previous, staged } of files) {
      const next = digest(staged);
      if (previous) {
        if (digest(path) !== previous) throw conflict();
        const folder = mkdtempSync(join(dirname(path), '.lumen-backup-'));
        backups.push(folder);
        const backup = join(folder, 'original');
        renameSync(path, backup);
        undo.push(() => publish(backup, path));
        if (digest(backup) !== previous) throw conflict();
      }
      if (exists(path)) throw conflict();
      publish(staged, path);
      undo.push(() => {
        if (digest(path) !== next) throw conflict();
        rmSync(path, { recursive: true });
      });
    }
  } catch (error) {
    let restored = true;
    for (const restore of undo.reverse()) {
      try { restore(); } catch { restored = false; }
    }
    // If a third party occupied a destination, retain the original for recovery.
    if (!restored) {
      backups.length = 0;
      throw conflict();
    }
    throw error;
  } finally {
    for (const folder of backups) rmSync(folder, { recursive: true, force: true });
  }
}

export function stagedReceipt(folder: string, receipt: Receipt) {
  const file = join(folder, 'receipt.json');
  writeFileSync(file, encodeReceipt(receipt), { flag: 'wx', mode: 0o600 });
  return file;
}

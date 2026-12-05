// Filesystem and Git trust checks for the ieeai-admin strict publisher.
//
// Containment is decided by filesystem identity (device and inode), never by
// comparing path strings, so case-insensitive spellings, symlinks and other
// aliases of the checkout or its Git directories are still recognised.
// Every validated path is kept and re-verified right before it is used.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
  writeSync,
} from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { GIT_ENV } from './publish-ancestry-guard.mjs';

export class Refusal extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
    this.detail = detail;
  }
}

// Git is run only from a fixed system location, never found through the caller's PATH.
export const TRUSTED_GIT_CANDIDATES = Object.freeze([
  '/usr/bin/git',
  '/bin/git',
]);
// The search path given to Git children, for any helper Git itself runs.
export const TRUSTED_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

const idOf = (st) => `${st.dev}:${st.ino}`;
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// A root-owned executable that no group or other user can modify.
function rootOwnedExecutable(path) {
  const st = statSync(path, { throwIfNoEntry: false });
  return Boolean(
    st?.isFile() && st.uid === 0 && (st.mode & 0o022) === 0 && st.mode & 0o111
  );
}

export function trustedGit(candidates = TRUSTED_GIT_CANDIDATES) {
  for (const candidate of candidates)
    if (rootOwnedExecutable(candidate)) return candidate;
  throw new Refusal(
    'GIT_UNTRUSTED',
    `no root-owned git executable at ${candidates.join(', ')}`
  );
}

// The executable a bare `git` command resolves to on this search path, or null when
// an empty or relative entry comes first (it would resolve against the working directory).
export function pathGit(pathValue = '') {
  for (const dir of String(pathValue).split(delimiter)) {
    if (!dir || !isAbsolute(dir)) return null;
    const candidate = join(dir, 'git');
    const st = statSync(candidate, { throwIfNoEntry: false });
    if (st?.isFile() && st.mode & 0o111) return realpathSync(candidate);
  }
  return null;
}

// The vendored ancestry guard runs `git` through the process search path. That lookup
// must reach the trusted executable, or the guard's answers cannot be trusted.
export function requireGuardGit(git, pathValue) {
  const found = pathGit(pathValue);
  if (!found || found !== realpathSync(git))
    throw new Refusal(
      'GIT_UNTRUSTED',
      `the git on PATH, which the ancestry guard runs, is not ${git}`
    );
}

export function gitIdentity(git, pin = pinToolchain(git, [], 'Git')) {
  return { path: git, realpath: pin.path, sha256: pin.sha256 };
}

// One absolute path exactly as Git printed it: only the single trailing record
// delimiter is removed, so a name that ends in whitespace keeps every byte.
export function decodeGitPath(buffer) {
  const text = UTF8.decode(buffer);
  if (text.length < 2 || !text.endsWith('\n'))
    throw new Refusal('OUTPUT_INVALID', 'Git printed a malformed path');
  const path = text.slice(0, -1);
  if (!path.startsWith('/') || path.includes('\0') || path.includes('\n'))
    throw new Refusal('OUTPUT_INVALID', 'Git printed a malformed path');
  return path;
}

function readGit(git, args, stdout = 'pipe') {
  return execFileSync(
    git,
    ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    {
      env: { PATH: TRUSTED_PATH, ...GIT_ENV },
      stdio: ['ignore', stdout, 'pipe'],
      timeout: 30_000,
    }
  );
}

function gitDirectory(git, location, flag) {
  return decodeGitPath(
    readGit(git, [...location, 'rev-parse', '--path-format=absolute', flag])
  );
}

function gitDirectories(git, location) {
  return ['--git-dir', '--git-common-dir'].map((flag) =>
    gitDirectory(git, location, flag)
  );
}

function hasEntry(dir, name) {
  return Boolean(lstatSync(join(dir, name), { throwIfNoEntry: false }));
}

// Bare repositories and linked Git administration directories have no .git entry.
function hasGitDirectoryMarkers(dir) {
  return (
    hasEntry(dir, 'HEAD') &&
    (hasEntry(dir, 'objects') ||
      hasEntry(dir, 'refs') ||
      hasEntry(dir, 'commondir'))
  );
}

export function protectedRoots(repo, git) {
  try {
    const location = ['-C', repo];
    const top = gitDirectory(git, location, '--show-toplevel');
    if (idOf(statSync(top)) !== idOf(statSync(repo)))
      throw new Refusal('OUTPUT_INVALID', '--repo must be the checkout root');
    const paths = [top, ...gitDirectories(git, location)];
    const checkout = realpathSync(top);
    const scanned = new Set();
    // Metadata can be outside its checkout. Follow the physical ancestors of
    // the checkout, per-worktree Git directory and common Git directory.
    for (const path of paths) {
      for (let ancestor = realpathSync(path); dirname(ancestor) !== ancestor;) {
        ancestor = dirname(ancestor);
        if (scanned.has(ancestor)) break;
        scanned.add(ancestor);
        if (ancestor === checkout) continue;
        const enclosing = ['-C', ancestor];
        if (hasEntry(ancestor, '.git')) {
          const enclosingTop = gitDirectory(git, enclosing, '--show-toplevel');
          if (idOf(statSync(enclosingTop)) !== idOf(statSync(ancestor)))
            throw new Error('ambiguous enclosing checkout');
          readGit(git, [...enclosing, 'ls-files', '--cached'], 'ignore');
          paths.push(enclosingTop, ...gitDirectories(git, enclosing));
        }
        if (hasGitDirectoryMarkers(ancestor)) {
          paths.push(
            ancestor,
            ...gitDirectories(git, [...enclosing, '--git-dir=.'])
          );
        }
      }
    }
    return paths.map((path) => {
      const st = statSync(path);
      if (!st.isDirectory()) throw new Error('not a directory');
      return idOf(st);
    });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(
      'OUTPUT_INVALID',
      'cannot resolve the checkout and its Git directories'
    );
  }
}

// True when the directory or any ancestor is one of the protected roots. The directory
// is canonicalised first, so each lexical parent is its real parent.
function insideRoots(dir, roots) {
  const protectedIds = new Set(roots);
  let path = realpathSync(dir);
  for (;;) {
    if (protectedIds.has(idOf(statSync(path)))) return true;
    const up = dirname(path);
    if (up === path) return false;
    path = up;
  }
}

function trustedOwner(st) {
  return st.uid === 0 || st.uid === process.getuid();
}

function trustedParents(dir) {
  for (let path = dir; ; path = dirname(path)) {
    const st = statSync(path);
    if (
      !st.isDirectory() ||
      !trustedOwner(st) ||
      (st.mode & 0o022 && !(st.mode & 0o1000))
    )
      return false;
    if (dirname(path) === path) return true;
  }
}

// A new entry in an existing directory outside every protected root. The returned
// destination keeps the canonical path and the parent's identity for re-verification.
export function newPathOutside(path, roots, label) {
  const name = basename(path);
  if (!name || name === '.' || name === '..')
    throw new Refusal('OUTPUT_INVALID', `${label} must name a new entry`);
  let parent;
  try {
    parent = realpathSync(dirname(path));
  } catch {
    throw new Refusal(
      'OUTPUT_INVALID',
      `${label} parent directory does not exist`
    );
  }
  const st = statSync(parent);
  if (!st.isDirectory())
    throw new Refusal('OUTPUT_INVALID', `${label} parent is not a directory`);
  if (insideRoots(parent, roots))
    throw new Refusal(
      'OUTPUT_INVALID',
      `${label} must be outside the checkout and its Git directories`
    );
  // Others may not rename or replace entries here, except under the sticky bit.
  if (!trustedParents(parent))
    throw new Refusal(
      'OUTPUT_INVALID',
      `${label} parent or ancestors are untrusted`
    );
  const real = join(parent, name);
  // lstat, so an existing symlink, even a dangling one, counts as existing.
  if (lstatSync(real, { throwIfNoEntry: false }))
    throw new Refusal('OUTPUT_INVALID', `${label} already exists`);
  return { label, path: real, parent, parentId: idOf(st) };
}

function verifyParent(dest, roots) {
  const st = statSync(dest.parent, { throwIfNoEntry: false });
  if (
    !st ||
    idOf(st) !== dest.parentId ||
    !trustedParents(dest.parent) ||
    insideRoots(dest.parent, roots)
  )
    throw new Refusal(
      'OUTPUT_CHANGED',
      `${dest.label} parent changed after validation`
    );
}

// The out-dir is created exclusively and privately; its identity is kept.
export function createOutDir(dest, roots) {
  verifyParent(dest, roots);
  try {
    mkdirSync(dest.path, { mode: 0o700 });
  } catch {
    throw new Refusal(
      'OUTPUT_INVALID',
      `${dest.label} could not be created exclusively`
    );
  }
  const st = lstatSync(dest.path);
  if (!st.isDirectory())
    throw new Refusal(
      'OUTPUT_CHANGED',
      `${dest.label} is not the created directory`
    );
  return { ...dest, id: idOf(st) };
}

export function verifyOutDir(out, roots) {
  const st = lstatSync(out.path, { throwIfNoEntry: false });
  if (
    !st?.isDirectory() ||
    idOf(st) !== out.id ||
    st.uid !== process.getuid() ||
    st.mode & 0o077
  )
    throw new Refusal(
      'OUTPUT_CHANGED',
      `${out.label} was replaced or its directory is no longer private`
    );
  verifyParent(out, roots);
}

// Distribution entries are validated before reading any bytes from them.
export function requireTrustedDistributionEntry(path, st) {
  if (
    !(st.isDirectory() || st.isFile()) ||
    !trustedOwner(st) ||
    st.mode & 0o022 ||
    !trustedParents(dirname(path))
  )
    throw new Refusal(
      'TOOLCHAIN_UNKNOWN',
      'installed distribution contains an untrusted entry'
    );
}

export function withReadDescriptor(path, consume) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    return consume(fd, fstatSync(fd));
  } finally {
    closeSync(fd);
  }
}

export function assertDescriptorUnchanged(fd, opened) {
  const current = fstatSync(fd);
  if (
    current.mode !== opened.mode ||
    current.uid !== opened.uid ||
    current.gid !== opened.gid ||
    current.size !== opened.size ||
    current.mtimeMs !== opened.mtimeMs ||
    current.ctimeMs !== opened.ctimeMs
  )
    throw new Error('opened file or directory changed');
}

function readSnapshot(fd, opened, consume) {
  const buffer = Buffer.allocUnsafe(
    Math.max(1, Math.min(opened.size, 64 * 1024))
  );
  let remaining = opened.size;
  while (remaining > 0) {
    const count = readSync(
      fd,
      buffer,
      0,
      Math.min(remaining, buffer.length),
      null
    );
    if (count === 0) throw new Error('opened file shrank');
    consume(buffer.subarray(0, count));
    remaining -= count;
  }
  if (readSync(fd, buffer, 0, 1, null) !== 0)
    throw new Error('opened file grew');
  assertDescriptorUnchanged(fd, opened);
}

export function hashOpenedFile(fd, opened) {
  const hash = createHash('sha256');
  readSnapshot(fd, opened, (chunk) => hash.update(chunk));
  return hash.digest('hex');
}

export function readBoundedFile(path, maxBytes, code) {
  try {
    return withReadDescriptor(path, (fd, opened) => {
      if (!opened.isFile())
        throw new Refusal(code, `${path} is not a regular file`);
      if (opened.size > maxBytes)
        throw new Refusal(code, `${path} exceeds ${maxBytes} bytes`);
      const bytes = Buffer.allocUnsafe(opened.size);
      let offset = 0;
      readSnapshot(fd, opened, (chunk) => {
        offset += chunk.copy(bytes, offset);
      });
      return bytes;
    });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    if (error.code === 'ENOENT') throw new Refusal(code, `${path} not found`);
    throw new Refusal(
      code,
      `${path} could not be read as a stable regular file`
    );
  }
}

function trustedToolchainFile(path, opened) {
  return (
    opened.isFile() &&
    trustedOwner(opened) &&
    !(opened.mode & 0o022) &&
    trustedParents(dirname(path))
  );
}

// Hash the same descriptor whose identity and trust properties are pinned.
export function pinToolchain(path, roots, label) {
  let real;
  try {
    real = realpathSync(path);
  } catch {
    throw new Refusal('TOOLCHAIN_UNKNOWN', `${label} not found`);
  }
  try {
    return withReadDescriptor(real, (fd, st) => {
      if (!trustedToolchainFile(real, st))
        throw new Error('file or ancestors are untrusted');
      if (insideRoots(dirname(real), roots))
        throw new Refusal(
          'TOOLCHAIN_UNKNOWN',
          `${label} must be outside the checkout and its Git directories`
        );
      return {
        label,
        path: real,
        id: idOf(st),
        size: st.size,
        mtimeMs: st.mtimeMs,
        ctimeMs: st.ctimeMs,
        sha256: hashOpenedFile(fd, st),
      };
    });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(
      'TOOLCHAIN_UNKNOWN',
      `${label} is not a trusted regular file`
    );
  }
}

export function verifyToolchain(pin) {
  try {
    const matches = withReadDescriptor(
      pin.path,
      (fd, st) =>
        trustedToolchainFile(pin.path, st) &&
        idOf(st) === pin.id &&
        st.size === pin.size &&
        st.mtimeMs === pin.mtimeMs &&
        st.ctimeMs === pin.ctimeMs &&
        hashOpenedFile(fd, st) === pin.sha256
    );
    if (matches) return;
  } catch {
    // Unavailable or changing descriptors cannot match the pin.
  }
  throw new Refusal(
    'TOOLCHAIN_CHANGED',
    `${pin.label} changed after it was pinned`
  );
}

// Writes only to a destination that passed validation, never through a symlink,
// and only when its parent is still the validated directory.
export function writeReceiptAt(dest, roots, receipt) {
  verifyParent(dest, roots);
  const fd = openSync(
    dest.path,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600
  );
  try {
    writeSync(fd, JSON.stringify(receipt, null, 2) + '\n');
  } finally {
    closeSync(fd);
  }
}

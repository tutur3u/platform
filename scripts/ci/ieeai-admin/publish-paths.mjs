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
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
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

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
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

export function gitIdentity(git) {
  const real = realpathSync(git);
  return { path: git, realpath: real, sha256: sha256(readFileSync(real)) };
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
    // Git's superproject query can print nothing when the enclosing index is
    // unreadable. Find boundaries by walking the checkout's physical ancestors.
    for (let ancestor = realpathSync(top); dirname(ancestor) !== ancestor;) {
      ancestor = dirname(ancestor);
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
  if (!st?.isDirectory() || idOf(st) !== out.id)
    throw new Refusal(
      'OUTPUT_CHANGED',
      `${out.label} was replaced after it was created`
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

// The toolchain is pinned by canonical path, identity, size, mtime and content hash.
export function pinToolchain(path, roots, label) {
  let real;
  try {
    real = realpathSync(path);
  } catch {
    throw new Refusal('TOOLCHAIN_UNKNOWN', `${label} not found`);
  }
  const st = statSync(real);
  if (
    !st.isFile() ||
    !trustedOwner(st) ||
    st.mode & 0o022 ||
    !trustedParents(dirname(real))
  )
    throw new Refusal(
      'TOOLCHAIN_UNKNOWN',
      `${label} is not a trusted regular file`
    );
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
    sha256: sha256(readFileSync(real)),
  };
}

export function verifyToolchain(pin) {
  const st = lstatSync(pin.path, { throwIfNoEntry: false });
  if (
    !st?.isFile() ||
    idOf(st) !== pin.id ||
    st.size !== pin.size ||
    st.mtimeMs !== pin.mtimeMs ||
    st.ctimeMs !== pin.ctimeMs ||
    !trustedOwner(st) ||
    st.mode & 0o022 ||
    !trustedParents(dirname(pin.path)) ||
    sha256(readFileSync(pin.path)) !== pin.sha256
  )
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

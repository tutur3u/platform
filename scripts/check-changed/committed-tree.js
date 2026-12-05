const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path').posix;

const MAX_SYMLINK_BYTES = 64 * 1024;
const OUTSIDE = Symbol('outside the repository');

function resolvePath(file, entryAt, linkAt, visit = () => {}) {
  if (path.isAbsolute(file)) return OUTSIDE;
  const pending = file.split('/').reverse();
  const parts = [];
  let hops = 0;
  while (pending.length) {
    const component = pending.pop();
    if (!component || component === '.') continue;
    if (component === '..') {
      if (!parts.length) return hops ? null : OUTSIDE;
      parts.pop();
      continue;
    }
    const prefix = [...parts, component].join('/');
    visit(prefix);
    const entry = entryAt(prefix);
    if (!entry) return null;
    if (entry.symlink) {
      if (++hops > 40) return null;
      const link = linkAt(entry, prefix);
      if (path.isAbsolute(link)) return null;
      pending.push(...link.split('/').reverse());
    } else {
      if (pending.length && entry.kind !== 'tree') return null;
      parts.push(component);
    }
  }
  return parts.length ? entryAt(parts.join('/')) : { kind: 'tree' };
}

function isWorkingTreePathOutside(rootDir, file) {
  const entryAt = (prefix) => {
    try {
      const stat = fs.lstatSync(path.join(rootDir, prefix));
      return {
        kind: stat.isDirectory() ? 'tree' : 'blob',
        symlink: stat.isSymbolicLink(),
      };
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      return null;
    }
  };
  return (
    resolvePath(file, entryAt, (_entry, prefix) =>
      fs.readlinkSync(path.join(rootDir, prefix))
    ) === OUTSIDE
  );
}

function readGitTree(rootDir, ref) {
  const git = (args, maxBuffer = 64 * 1024 * 1024) =>
    execFileSync('git', ['-C', rootDir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer,
    });
  const commit = git([
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref}^{commit}`,
  ]).trim();
  const entries = new Map();
  for (const row of git([
    'ls-tree',
    '-r',
    '-t',
    '-l',
    '-z',
    '--full-tree',
    commit,
  ]).split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const [mode, kind, object, size] = row.slice(0, tab).trim().split(/\s+/);
    entries.set(row.slice(tab + 1), {
      symlink: mode === '120000',
      kind,
      object,
      size: Number(size),
    });
  }

  function readBlob(entry, file, maxBytes) {
    if (maxBytes !== undefined && entry.size > maxBytes)
      throw new Error(`${file} exceeds the ${maxBytes}-byte limit`);
    return git(
      ['cat-file', 'blob', entry.object],
      maxBytes === undefined ? undefined : maxBytes + 1
    );
  }

  const resolve = (file, visit) =>
    resolvePath(
      file,
      (prefix) => entries.get(prefix),
      (entry, prefix) => readBlob(entry, prefix, MAX_SYMLINK_BYTES),
      visit
    );

  function* readBatch(batch, bytes) {
    const input = batch.map(([, entry]) => `${entry.object}\n`).join('');
    const result = execFileSync('git', ['-C', rootDir, 'cat-file', '--batch'], {
      input,
      maxBuffer: bytes,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let offset = 0;
    for (const [file, entry] of batch) {
      const newline = result.indexOf(10, offset);
      const end = newline + 1 + entry.size;
      const expected = `${entry.object} blob ${entry.size}`;
      if (
        newline < 0 ||
        result.toString('ascii', offset, newline) !== expected ||
        result[end] !== 10
      ) {
        throw new Error(`Invalid committed blob for ${file}`);
      }
      yield [file, result.toString('utf8', newline + 1, end)];
      offset = end + 1;
    }
  }

  function* readTextFiles(files, { maxBytes } = {}) {
    const batchLimit = 8 * 1024 * 1024;
    let batch = [];
    let bytes = 0;
    for (const file of files) {
      const entry = resolve(file);
      if (entry?.kind !== 'blob') continue;
      if (maxBytes !== undefined && entry.size > maxBytes)
        throw new Error(`${file} exceeds the ${maxBytes}-byte limit`);
      const cost = entry.size + 128;
      if (batch.length && bytes + cost > batchLimit) {
        yield* readBatch(batch, bytes);
        batch = [];
        bytes = 0;
      }
      batch.push([file, entry]);
      bytes += cost;
    }
    if (batch.length) yield* readBatch(batch, bytes);
  }

  return {
    files: [...entries.keys()],
    readTextFiles,
    findTextFiles(pattern, pathspecs) {
      try {
        return git([
          'grep',
          '-Ilz',
          '-E',
          '-e',
          pattern,
          commit,
          '--',
          ...pathspecs,
        ])
          .split('\0')
          .filter(Boolean)
          .map((match) => match.slice(commit.length + 1));
      } catch (error) {
        if (error.status !== 1) throw error;
        return [];
      }
    },
    exists: (file) => Boolean(resolve(file)?.kind),
    isOutside: (file) => resolve(file) === OUTSIDE,
    isSymlink: (file) => entries.get(file)?.symlink === true,
    visitPath: resolve,
    readText(file, { maxBytes } = {}) {
      const entry = resolve(file);
      return entry?.kind === 'blob' ? readBlob(entry, file, maxBytes) : null;
    },
  };
}

function existsAtCommit(rootDir, commit, file) {
  try {
    execFileSync(
      'git',
      ['-C', rootDir, 'cat-file', '-e', `${commit}:${file}`],
      {
        stdio: 'ignore',
      }
    );
    return true;
  } catch (error) {
    if (error.status !== 128 && error.status !== 1) throw error;
    return false;
  }
}

module.exports = { existsAtCommit, isWorkingTreePathOutside, readGitTree };

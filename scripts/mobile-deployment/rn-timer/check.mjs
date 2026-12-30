// Decides whether a commit may ship on the strength of an earlier approval.
//
// Workflows run this file from the approved commit, never from the commit it
// judges. Everything is read from git objects. Whatever cannot be read stops.
import { execFileSync } from 'node:child_process';
import { APP, approvalFile, SHA, Stop, stopUnless } from './facts.mjs';
import { sameAppPackages } from './lockfile.mjs';
import { harmlessKind, isTestFile, outsideKind } from './paths.mjs';
import { importReasons, isImage, wordReasons } from './source.mjs';

export const MAIN = 'refs/remotes/origin/main';
const NONE = '0'.repeat(40);
const FILE = '100644';
const ABSENT = '000000';

export function repository(cwd) {
  const bytes = (...args) =>
    execFileSync('git', args, {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C' },
      maxBuffer: 512 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const text = (...args) => bytes(...args).toString('utf8');
  return {
    bytes,
    text,
    line: (...args) => text(...args).trim(),
    isAncestor(older, newer) {
      try {
        bytes('merge-base', '--is-ancestor', older, newer);
        return true;
      } catch (error) {
        if (error.status === 1) return false;
        throw new Stop('Git cannot compare the commits.');
      }
    },
  };
}

/** Every changed path between two complete trees. Renames stay two changes. */
export function changes(git, before, after) {
  const fields = git
    .text(
      'diff-tree',
      '-r',
      '-z',
      '--raw',
      '--no-renames',
      '--no-abbrev',
      '--no-ext-diff',
      '--ignore-submodules=none',
      before,
      after,
      '--'
    )
    .split('\0');
  stopUnless(fields.pop() === '', 'The list of changes is incomplete.');
  stopUnless(fields.length % 2 === 0, 'The list of changes is unreadable.');
  const found = [];
  for (let index = 0; index < fields.length; index += 2) {
    const match =
      /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([A-Z])$/u.exec(
        fields[index]
      );
    stopUnless(match, 'A change is unreadable.');
    const [, oldMode, newMode, oldBlob, newBlob, status] = match;
    found.push({
      path: fields[index + 1],
      oldMode,
      newMode,
      oldBlob,
      newBlob,
      status,
    });
  }
  return found;
}

const APPROVAL =
  /^commit ([0-9a-f]{40})\ntree ([0-9a-f]{40})\nplatform (android|ios)\ndate (\d{4}-\d{2}-\d{2})\n$/u;

/** Fetches main again, so that a changed approval is seen. */
export function refreshMain(git) {
  try {
    git.bytes(
      'fetch',
      '--quiet',
      '--no-tags',
      'origin',
      '+refs/heads/main:refs/remotes/origin/main'
    );
  } catch {
    throw new Stop('Main cannot be fetched.');
  }
}

/**
 * What the approval file of a platform on main says: commit, tree, platform and
 * date, set by a change that touched nothing else. Returns that change as well.
 */
export function readApproval(git, platform, main = MAIN) {
  const file = approvalFile(platform);
  let entry;
  try {
    entry = git.text('ls-tree', '-z', main, '--', file);
  } catch {
    throw new Stop('Main cannot be read.');
  }
  stopUnless(entry, `No commit is approved for upload on ${platform}.`);
  const blob = /^100644 blob ([0-9a-f]{40})\t([^\0]+)\0$/u.exec(entry);
  stopUnless(blob?.[2] === file, 'The approval is not a plain file.');
  const content = APPROVAL.exec(
    git.bytes('cat-file', 'blob', blob[1]).toString('latin1')
  );
  stopUnless(
    content,
    'The approval holds something other than commit, tree, platform and date.'
  );
  const [, approved, tree, named, date] = content;
  stopUnless(named === platform, 'The approval names another platform.');
  stopUnless(
    new Date(`${date}T00:00:00Z`).toJSON()?.startsWith(date),
    'The date of the approval does not exist.'
  );
  stopUnless(isCommit(git, approved), 'The approved commit does not exist.');
  stopUnless(
    git.line('rev-parse', `${approved}^{tree}`) === tree,
    'The approved tree does not belong to the approved commit.'
  );
  stopUnless(
    git.isAncestor(approved, main),
    'The approved commit is not on main.'
  );
  const change = git.line(
    'log',
    '-1',
    '--first-parent',
    '--format=%H',
    main,
    '--',
    file
  );
  stopUnless(SHA.test(change), 'The change that approved it is unknown.');
  const parents = git.line('show', '-s', '--format=%P', change).split(' ');
  stopUnless(
    parents.length === 1 && SHA.test(parents[0]),
    'The approval was not set by a single change.'
  );
  const changed = changes(git, parents[0], change);
  stopUnless(
    changed.length === 1 &&
      changed[0].path === file &&
      changed[0].newBlob === blob[1],
    'The change that set the approval touched other files.'
  );
  return { approved, change };
}

export function isCommit(git, sha) {
  if (!SHA.test(sha ?? '')) return false;
  try {
    return git.line('cat-file', '-t', sha) === 'commit';
  } catch {
    return false;
  }
}

/** The files of a commit, as the import rule reads them. */
function filesOf(git, commit) {
  const names = git
    .text('ls-tree', '-r', '-z', '--name-only', commit, '--', APP)
    .split('\0')
    .filter(Boolean);
  const texts = new Map();
  return {
    names,
    within: (folder) => names.filter((name) => name.startsWith(folder)),
    read(path) {
      if (!texts.has(path))
        texts.set(path, decodeText(git.bytes('show', `${commit}:${path}`)));
      return texts.get(path);
    },
  };
}

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Stop('A source file is not readable text.');
  }
}

/** Two names that a Mac reads as one could swap a checked file for another. */
function requireDistinctNames(names) {
  const seen = new Set();
  for (const name of names) {
    const plain = name.normalize('NFC').toLowerCase();
    stopUnless(!seen.has(plain), `Two files share the name ${name}.`);
    seen.add(plain);
  }
}

function appReasons(git, change, sides) {
  const { path, oldMode, newMode, oldBlob, newBlob, status } = change;
  const kind = harmlessKind(path);
  if (!kind) return ['it is not on the harmless list'];
  const modes =
    { A: [ABSENT, FILE], D: [FILE, ABSENT], M: [FILE, FILE] }[status] ?? [];
  if (oldMode !== modes[0] || newMode !== modes[1])
    return ['it is not a plain file'];
  const reasons = [];
  for (const [blob, files] of [
    [oldBlob, sides.before],
    [newBlob, sides.after],
  ]) {
    if (blob === NONE) continue;
    if (kind === 'image') {
      if (!isImage(path, git.bytes('cat-file', 'blob', blob)))
        reasons.push('it is not the picture its name says');
    } else if (kind === 'code') {
      const text = files.read(path);
      reasons.push(
        ...importReasons(path, text, files),
        ...wordReasons(path, text)
      );
    }
  }
  return [...new Set(reasons)];
}

function outsideReasons(git, change, before, after) {
  switch (outsideKind(change.path)) {
    case 'stop':
      return ['the build or the upload uses it'];
    case 'lockfile': {
      if (change.oldMode !== FILE || change.newMode !== FILE)
        return ['it is not a plain file'];
      const read = (commit) => git.text('show', `${commit}:bun.lock`);
      let same = false;
      try {
        same = sameAppPackages(read(before), read(after));
      } catch (error) {
        return [error instanceof Stop ? error.message : 'it is unreadable'];
      }
      return same ? [] : ['it changes a package of the app'];
    }
    default:
      return [];
  }
}

const list = (blocked) =>
  blocked
    .slice(0, 20)
    .map(({ path, reasons }) => `${path}: ${reasons.join('; ')}`)
    .concat(blocked.length > 20 ? [`and ${blocked.length - 20} more`] : [])
    .join('\n');

/**
 * Stops unless everything between the approved commit and the candidate is
 * harmless. `control` is the commit whose workflow files run; its build and
 * upload files must equal the approved ones too.
 */
export function requireHarmless(git, { approved, candidate, control }) {
  for (const commit of [approved, candidate, control])
    stopUnless(isCommit(git, commit), 'A commit cannot be read.');
  stopUnless(
    git.isAncestor(approved, candidate),
    'The approved commit is not an ancestor of the new commit.'
  );
  stopUnless(
    git.isAncestor(approved, control),
    'The approved commit is not an ancestor of the running workflow.'
  );
  const sides = {
    before: filesOf(git, approved),
    after: filesOf(git, candidate),
  };
  requireDistinctNames(sides.after.names);
  const blocked = [];
  for (const change of changes(git, approved, candidate)) {
    const reasons = change.path.startsWith(APP)
      ? appReasons(git, change, sides)
      : outsideReasons(git, change, approved, candidate);
    if (reasons.length) blocked.push({ path: change.path, reasons });
  }
  // The lockfile of the running workflow is not used: jobs install the candidate.
  for (const { path } of changes(git, approved, control))
    if (
      outsideKind(path) === 'stop' &&
      !blocked.some((entry) => entry.path === path)
    )
      blocked.push({ path, reasons: ['the running workflow uses it'] });
  if (blocked.length)
    throw new Stop(`These changes need an approval:\n${list(blocked)}`);
}

/** Whether a tester would get anything new since the last upload. */
export function appChanged(git, last, candidate) {
  return changes(git, last, candidate).some(({ path }) => {
    if (path.startsWith(APP))
      return path !== `${APP}README.md` && !isTestFile(path);
    const kind = outsideKind(path);
    if (kind !== 'lockfile') return kind === 'stop';
    const read = (commit) => git.text('show', `${commit}:bun.lock`);
    return !sameAppPackages(read(last), read(candidate));
  });
}

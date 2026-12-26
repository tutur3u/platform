const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { isBranchNameValid } = require('./plan.js');
const { pushSkip } = require('./push-skip.js');

const ROOT = path.resolve(__dirname, '../..');
const MAX_DIFF_BYTES = 16 * 1024 * 1024;
const ZERO_SHA = /^0+$/;
const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function git(args, execFile = execFileSync, options = {}) {
  const output = execFile('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
  return args.includes('-z') ? output : output.trim();
}

function tryGit(args, execFile) {
  try {
    return git(args, execFile);
  } catch {
    return null;
  }
}

function validationBranch(execFile, pushes = []) {
  if (pushes.length) return { pushedBranches: pushedBranches(pushes) };
  const local = tryGit(['branch', '--show-current'], execFile);
  if (!local?.startsWith('tmp/')) return { branch: local };
  const upstream =
    tryGit(
      ['for-each-ref', '--format=%(upstream:remoteref)', `refs/heads/${local}`],
      execFile
    ) ||
    tryGit(
      ['for-each-ref', '--format=%(upstream)', `refs/heads/${local}`],
      execFile
    );
  return upstream?.startsWith('refs/heads/')
    ? { branch: upstream.slice('refs/heads/'.length), localBranch: local }
    : { branch: local };
}

// Null when the two histories cannot be compared, as in a shallow clone.
function resolveBase(explicit, execFile) {
  if (explicit)
    return git(['rev-parse', '--verify', `${explicit}^{commit}`], execFile);
  // A merge base equal to HEAD still diffs uncommitted work against HEAD.
  return tryGit(['merge-base', 'HEAD', 'origin/main'], execFile);
}

function parseNameStatus(output) {
  if (!output) return [];
  const fields = output.split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 2)
    throw new Error('Invalid NUL-delimited git name-status output');
  const changes = [];
  for (let i = 0; i < fields.length; i += 2)
    changes.push({ status: fields[i][0], file: fields[i + 1] });
  return changes;
}

function collectChanges(base, committed, execFile, tip = 'HEAD') {
  const range = committed ? [base, tip] : [base];
  let output;
  try {
    output = git(
      ['diff', '--name-status', '-z', '--no-renames', ...range, '--'],
      execFile,
      { maxBuffer: MAX_DIFF_BYTES }
    );
  } catch (error) {
    if (error.code !== 'ENOBUFS') throw error;
    throw new Error(
      `Git diff output is too large (ENOBUFS). The limit is ${MAX_DIFF_BYTES / 1024 / 1024} MiB. Fetch the destination branch and retry with a smaller comparison range.`,
      { cause: error }
    );
  }
  const changes = parseNameStatus(output);
  if (!committed) {
    const untracked = git(
      ['ls-files', '--others', '--exclude-standard', '-z'],
      execFile
    );
    for (const file of untracked.split('\0').filter(Boolean)) {
      changes.push({ status: 'A', file });
    }
  }
  const unique = new Map(changes.map((change) => [change.file, change]));
  return [...unique.values()].sort((a, b) => a.file.localeCompare(b.file));
}

// Pre-push stdin: "<local ref> <local sha> <remote ref> <remote sha>" lines.
function pushedRefs(stdin) {
  const refs = [];
  for (const [index, raw] of stdin.split('\n').entries()) {
    const line = raw.replace(/\r$/, '');
    if (!line) continue;
    const fields = line.split(' ');
    if (
      fields.length !== 4 ||
      fields.some((field) => !field || /[\x00-\x1f\x7f]/.test(field))
    ) {
      throw new Error(
        `pre-push input line ${index + 1} must have four fields separated by single ASCII spaces`
      );
    }
    if (!OBJECT_ID.test(fields[1]) || !OBJECT_ID.test(fields[3])) {
      throw new Error(
        `pre-push input line ${index + 1} has an invalid object ID`
      );
    }
    refs.push(fields);
  }
  return refs;
}

function resolveObject(ref, type, execFile) {
  return tryGit(
    [
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      `${ref}^{${type}}`,
    ],
    execFile
  );
}

function validatePushedObjects(refs, execFile) {
  const shas = new Set(refs.flatMap(([, local, , remote]) => [local, remote]));
  for (const sha of shas) {
    if (!ZERO_SHA.test(sha) && !resolveObject(sha, 'object', execFile)) {
      throw new Error(
        `pre-push object ${sha} is not available locally; fetch the destination refs and retry`
      );
    }
  }
}

function pushedCommitIds(refs, remote, execFile) {
  const isTag = (destination) => destination.startsWith('refs/tags/');
  const remoteDefault = refs.some(([, , destination]) => isTag(destination))
    ? (resolveObject(`refs/remotes/${remote}/HEAD`, 'commit', execFile) ??
      resolveObject(`refs/remotes/${remote}/main`, 'commit', execFile))
    : null;
  const commits = new Set();
  const peeled = new Map();
  for (const [, sha, destination] of refs) {
    if (!peeled.has(sha))
      peeled.set(sha, resolveObject(sha, 'commit', execFile));
    const commit = peeled.get(sha);
    if (!commit || commits.has(commit)) continue;
    if (
      isTag(destination) &&
      remoteDefault &&
      tryGit(
        ['merge-base', '--is-ancestor', commit, remoteDefault],
        execFile
      ) !== null
    ) {
      continue;
    }
    commits.add(commit);
  }
  return [...commits];
}

function pushedBranches(refs) {
  return refs
    .filter((parts) => parts[2].startsWith('refs/heads/'))
    .map((parts) => parts[2].slice('refs/heads/'.length));
}

// Every pushed branch is type-checked. A push of tags alone changes no code.
function needsTypeCheck([, , destination]) {
  return destination.startsWith('refs/heads/');
}

/**
 * Decide what a push checks. By default that is branch name, formatting, lint,
 * relevant docs inventory and shadcn checks, affected root script tests, and
 * types for every pushed branch.
 * `TUTURUUU_PRE_PUSH=1` or `tuturuuu.prePush true` selects the full gate.
 * `TUTURUUU_PRE_PUSH=0` skips, and needs `TUTURUUU_PRE_PUSH_REASON` so the
 * output shows why. `needsTree` is false when every selected check reads the
 * pushed commits from Git.
 */
function hookDecision({ stdin, env, execFile, host = null, needsTree = true }) {
  const skip = pushSkip(env);
  if (skip) return skip;
  const full =
    env.TUTURUUU_PRE_PUSH === '1' ||
    tryGit(['config', '--bool', 'tuturuuu.prePush'], execFile)?.trim() ===
      'true';
  if (!full && /^(?:1|true)$/i.test(env.CI ?? ''))
    return { run: false, reason: 'CI runs its own checks' };
  const refs = pushedRefs(stdin);
  validatePushedObjects(refs, execFile);
  const pushed = refs.filter(([, local]) => !ZERO_SHA.test(local));
  if (!pushed.length) return { run: false, reason: 'nothing to check' };
  const invalid = pushedBranches(pushed).filter(
    (name) => !isBranchNameValid(name)
  );
  if (invalid.length)
    return {
      run: false,
      failed: true,
      reason: `invalid pushed branch names: ${invalid.join(', ')}; use a type/description publication branch`,
    };
  const typed = pushed.filter((ref) => needsTypeCheck(ref));
  const types = full || typed.length > 0;
  // A push that needs the check is refused when the tree cannot show the
  // commit, unless this host may not check it anyway.
  const unreadable = (reason, required = types) => ({
    run: false,
    failed: required && (full || !host),
    reason: host && !full ? `${reason}; ${host}` : reason,
  });
  const head = tryGit(['rev-parse', 'HEAD'], execFile);
  // The tree shows one commit. Every other branch tip in this push is unseen.
  const unseen = pushed.filter(
    (ref) => ref[1] !== head && !ref[2].startsWith('refs/tags/')
  );
  const refused = needsTree
    ? unseen.filter((ref) => full || typed.includes(ref))
    : [];
  if (refused.length)
    return unreadable(
      `the commit pushed to ${refused.map((ref) => ref[2].replace('refs/heads/', '')).join(', ')} is not checked out; check it out and push from there`
    );
  if (!pushed.some((ref) => ref[1] === head))
    return full
      ? { run: true, full, types, committedOnly: true, pushed }
      : unreadable('the pushed commit is not checked out', false);
  if (
    git(['status', '--porcelain=v1', '-z', '--untracked-files=no'], execFile)
  ) {
    return unreadable(
      'tracked files are dirty; commit or preserve them before checking a pushed HEAD'
    );
  }
  return {
    run: true,
    full,
    types,
    pushed,
    ...(unseen.length && { unseen: unseen.map((ref) => ref[2]) }),
  };
}

module.exports = {
  collectChanges,
  git,
  hookDecision,
  parseNameStatus,
  pushedCommitIds,
  resolveBase,
  tryGit,
  validationBranch,
};

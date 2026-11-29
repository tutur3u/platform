const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { isBranchNameValid } = require('./plan.js');

const ROOT = path.resolve(__dirname, '../..');
const ZERO_SHA = /^0+$/;

function git(args, execFile = execFileSync) {
  const output = execFile('git', args, { cwd: ROOT, encoding: 'utf8' });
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

function resolveBase(explicit, execFile) {
  if (explicit)
    return git(['rev-parse', '--verify', `${explicit}^{commit}`], execFile);
  // A merge base equal to HEAD still diffs uncommitted work against HEAD.
  const mergeBase = tryGit(['merge-base', 'HEAD', 'origin/main'], execFile);
  return mergeBase ?? tryGit(['rev-parse', '--verify', 'HEAD^'], execFile);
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

function collectChanges(base, committed, execFile) {
  const range = committed ? [base, 'HEAD'] : [base];
  const changes = parseNameStatus(
    git(
      ['diff', '--name-status', '-z', '--no-renames', ...range, '--'],
      execFile
    )
  );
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
  return stdin
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 4 && !ZERO_SHA.test(parts[1]));
}

function pushedBranches(refs) {
  return refs
    .filter((parts) => parts[2].startsWith('refs/heads/'))
    .map((parts) => parts[2].slice('refs/heads/'.length));
}

function hookDecision({ stdin, env, execFile }) {
  const configured = tryGit(['config', '--bool', 'tuturuuu.prePush'], execFile);
  const optedIn =
    env.TUTURUUU_PRE_PUSH === '1' ||
    (env.TUTURUUU_PRE_PUSH !== '0' && configured === 'true');
  if (!optedIn) return { run: false, reason: 'not opted in' };
  const pushed = pushedRefs(stdin);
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
  const head = tryGit(['rev-parse', 'HEAD'], execFile);
  if (!pushed.some((parts) => parts[1] === head)) {
    return {
      run: false,
      reason: 'pushed commits are not HEAD; run bun check:changed manually',
    };
  }
  if (
    git(['status', '--porcelain=v1', '-z', '--untracked-files=no'], execFile)
  ) {
    return {
      run: false,
      failed: true,
      reason:
        'tracked files are dirty; commit or preserve them before checking a pushed HEAD',
    };
  }
  return { run: true };
}

module.exports = {
  collectChanges,
  git,
  hookDecision,
  parseNameStatus,
  pushedRefs,
  resolveBase,
  tryGit,
  validationBranch,
};

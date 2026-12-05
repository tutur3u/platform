#!/usr/bin/env node
// F-1090 publisher preflight: source-lineage guard (standalone candidate, revision 5).
//
// Run FIRST in normal publisher preflight, before any provider credential is
// loaded and before any mutation. Read-only Git: one fixed Git environment,
// no lazy fetch, no replace objects, no user or system config; never moves refs.
//
// Normal publish passes only when ALL hold:
//   1. the repository is a full clone that reads objects only from its own
//      store: not shallow, not partial/promisor, no grafts, no replace refs
//      and no object alternates file;
//   2. refs/heads/main (fixed; not caller-selectable) equals the independently
//      read-back fresh main SHA (--main-sha);
//   3. the exact serving source (--serving-sha) and the candidate exist;
//   4. HEAD, a supported full index, and on-disk source match the candidate.
//      The complete staged index must equal the candidate entry for entry, with
//      no intent-to-add, hidden or unmerged entries. This check requires an
//      exclusively owned checkout and covers the checked-out paths, file modes,
//      file bytes, and recorded symlink targets;
//   5. the candidate equals canonical main;
//   6. serving is an ancestor of (or equal to) the candidate.
// Anything unknown, stale, shallow, missing, dirty or diverged exits 2.
//
// Exceptional release: only with --exception <approval.json> AND
// --approval-sha256 <digest held by release custody>. The file must hash to
// that digest, bind the exact candidate and serving SHAs, use strict UTC
// ISO-8601 times, and stay inside fixed windows. Checks 1-4 still apply.
// The result records the approval digest and reconciliation as OWED.
//
// Output: exactly one JSON line on stdout. A publisher must parse it and
// require decision "PASS" with its own candidate_sha; exit 0 alone is not proof.
// Exit codes: 0 pass, 2 refused or internal error, 64 usage.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync,
  readlinkSync, readSync, realpathSync, statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CANONICAL_REF = 'refs/heads/main';
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CREDENTIAL_ENV = /^(CLOUDFLARE_|CF_|WRANGLER_.*(TOKEN|KEY|SECRET|AUTH)|IEEAI_.*(SECRET|KEY|TOKEN))/;
const HOUR = 3_600_000;
export const APPROVAL_MAX_WINDOW_MS = 24 * HOUR;
export const RECONCILIATION_MAX_MS = 7 * 24 * HOUR;
const APPROVAL_MAX_BYTES = 16 * 1024;
const APPROVAL_FIELDS = ['approval_id', 'approved_by', 'approved_at', 'expires_at', 'candidate_sha', 'serving_sha',
  'reason', 'reconciliation_owner', 'reconciliation_due'];

// One environment for every Git call: no lazy fetch, no prompts, no user or system config.
export const GIT_ENV = Object.freeze({
  GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', HOME: '/nonexistent', LC_ALL: 'C',
});
const GIT_CONFIG = [
  '--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.hooksPath=/dev/null',
];
const PATH_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

class UsageError extends Error {}
class Refusal extends Error {
  constructor(code, detail) { super(`${code}: ${detail}`); this.code = code; this.detail = detail; }
}

function parseArgs(argv) {
  const out = {};
  const map = {
    '--repo': 'repo', '--main-sha': 'mainSha', '--serving-sha': 'servingSha', '--candidate-sha': 'candidateSha',
    '--exception': 'exception', '--approval-sha256': 'approvalSha256',
  };
  for (let i = 0; i < argv.length; i += 2) {
    const k = map[argv[i]];
    if (!k) throw new UsageError(`unsupported argument ${argv[i]}`);
    if (argv[i + 1] === undefined || Object.hasOwn(out, k)) throw new UsageError(`bad or repeated argument ${argv[i]}`);
    out[k] = argv[i + 1];
  }
  return out;
}

function gitRun(repo, args, encoding = 'utf8') {
  return execFileSync('git', [...GIT_CONFIG, '-C', repo, ...args], {
    encoding, maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, ...GIT_ENV },
  });
}

// Trimmed output, for fixed tokens and object ids only. Paths go through gitPath.
function git(repo, args, { allowFail = false } = {}) {
  try {
    return gitRun(repo, args).trim();
  } catch {
    if (allowFail) return null;
    throw new Refusal('GIT_ERROR', `git ${args.join(' ')} failed`);
  }
}

// One absolute path exactly as Git printed it. Only the single trailing record delimiter is removed, so a name
// that ends in whitespace or a newline keeps every byte. Anything else Git prints here is refused.
function gitPath(repo, args) {
  let path;
  try {
    path = PATH_DECODER.decode(gitRun(repo, args, 'buffer'));
  } catch {
    throw new Refusal('GIT_ERROR', `git ${args.join(' ')} failed or printed a path that is not UTF-8`);
  }
  if (path.length < 2 || !path.startsWith('/') || !path.endsWith('\n') || path.includes('\0')) {
    throw new Refusal('GIT_ERROR', `git ${args.join(' ')} printed a malformed path`);
  }
  return path.slice(0, -1);
}

function isDirectory(path) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isAncestor(repo, a, b) {
  try {
    gitRun(repo, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw new Refusal('LINEAGE_UNKNOWN', `merge-base ${a} ${b} errored (status ${e.status})`);
  }
}

// True when any partial-clone or promisor setting is present; a Git error other than "no match" refuses.
function promisorConfig(repo) {
  try {
    return gitRun(repo, ['config', '--get-regexp', '^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$']).trim() !== '';
  } catch (e) {
    if (e.status === 1) return false;
    throw new Refusal('GIT_ERROR', 'git config read failed');
  }
}

function requireSha(name, v) {
  if (!v || !SHA.test(v)) throw new Refusal('REVISION_UNKNOWN', `${name} must be a full lowercase 40-hex SHA, got ${JSON.stringify(v ?? null)}`);
}

function requireCommit(repo, name, sha) {
  const t = git(repo, ['cat-file', '-t', `${sha}^{commit}`], { allowFail: true });
  if (t !== 'commit') throw new Refusal('HISTORY_MISSING', `${name} ${sha} is not present as a commit`);
}

function gitRecords(repo, args) {
  try {
    const records = PATH_DECODER.decode(gitRun(repo, args, 'buffer')).split('\0');
    if (records.pop() !== '') throw new Error('unterminated Git record');
    return records;
  } catch {
    throw new Refusal('GIT_ERROR', `cannot read ${args[0]} records`);
  }
}

function sparseEnabled(repo, key) {
  try {
    return gitRun(repo, ['config', '--type=bool', '--get', key]).trim() === 'true';
  } catch (error) {
    if (error.status === 1) return false;
    throw new Refusal('GIT_ERROR', `cannot read ${key}`);
  }
}

// Every blob in the candidate tree, keyed by path.
function candidateEntries(repo, candidate) {
  const entries = new Map();
  for (const record of gitRecords(repo, ['ls-tree', '-r', '--full-tree', '-z', candidate])) {
    const match = /^(100644|100755|120000) blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(record);
    if (!match) throw new Refusal('TREE_UNSUPPORTED', 'candidate contains a non-blob or unsupported mode');
    entries.set(match[3], { mode: match[1], oid: match[2] });
  }
  return entries;
}

// True when the cached comparison finds no difference. `ita` shows or hides intent-to-add entries.
function stagedEqualsCandidate(repo, candidate, ita) {
  try {
    gitRun(repo, ['diff-index', '--cached', '--quiet', '--no-ext-diff', '--no-textconv', ita,
      '--ignore-submodules=none', candidate, '--']);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw new Refusal('GIT_ERROR', 'cannot compare index against candidate');
  }
}

function requireCandidateIndex(repo, candidate, entries) {
  if (sparseEnabled(repo, 'core.sparseCheckout') || sparseEnabled(repo, 'index.sparse')) {
    throw new Refusal('INDEX_UNSUPPORTED', 'sparse checkout or sparse index configured');
  }
  // -v lowercases assume-unchanged entries; --sparse leaves sparse directories visible.
  // Only ordinary, cached paths are supported. The checks below cover the entries' contents.
  if (gitRecords(repo, ['ls-files', '-v', '--sparse', '-z']).some((record) => !record.startsWith('H '))) {
    throw new Refusal('INDEX_UNSUPPORTED', 'index contains hidden or unmerged entries');
  }
  // An intent-to-add entry lists as an ordinary cached path above. One cached comparison hides it and the other
  // shows it as an empty file, so at least one of them differs whenever such an entry exists: the shown one for a
  // path outside the candidate, the hidden one for a path inside it. Both must agree with the candidate.
  const hidden = stagedEqualsCandidate(repo, candidate, '--ita-invisible-in-index');
  const shown = stagedEqualsCandidate(repo, candidate, '--ita-visible-in-index');
  if (hidden !== shown) throw new Refusal('INDEX_UNSUPPORTED', 'index contains intent-to-add entries');
  if (!hidden) throw new Refusal('TREE_DIRTY', 'index differs from candidate');
  // Independent of any diff option: the staged entries are exactly the candidate's blobs, all at stage 0.
  // Stage-0 paths are unique, so an equal count with every entry matched means the two sets are equal.
  const staged = gitRecords(repo, ['ls-files', '--stage', '--sparse', '-z']);
  for (const record of staged) {
    const match = /^(\d{6}) ([0-9a-f]{40}) ([0-3])\t([\s\S]+)$/.exec(record);
    if (!match || match[3] !== '0') throw new Refusal('INDEX_UNSUPPORTED', 'index contains unmerged or unreadable entries');
    const entry = entries.get(match[4]);
    if (!entry || entry.mode !== match[1] || entry.oid !== match[2]) {
      throw new Refusal('TREE_DIRTY', 'index contains an entry that is not in the candidate');
    }
  }
  if (staged.length !== entries.size) throw new Refusal('TREE_DIRTY', 'index is missing candidate paths');
}

function fileMatches(path, mode, oid, stat, buffer) {
  if (mode === '120000') {
    if (!stat.isSymbolicLink()) return false;
    const target = readlinkSync(path, { encoding: 'buffer' });
    return createHash('sha1').update(`blob ${target.length}\0`).update(target).digest('hex') === oid;
  }
  if (!stat.isFile() || Boolean(stat.mode & 0o100) !== (mode === '100755')) return false;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev ||
        opened.size !== stat.size || opened.mode !== stat.mode) return false;
    const hash = createHash('sha1').update(`blob ${opened.size}\0`);
    let left = opened.size;
    while (left > 0) {
      const count = readSync(fd, buffer, 0, Math.min(left, buffer.length), null);
      if (count === 0) return false;
      hash.update(buffer.subarray(0, count));
      left -= count;
    }
    return readSync(fd, buffer, 0, 1, null) === 0 && hash.digest('hex') === oid;
  } finally {
    closeSync(fd);
  }
}

function requireCandidateFiles(repo, entries) {
  const files = new Map(entries);
  const directories = new Set();
  const buffer = Buffer.alloc(64 * 1024);
  for (const path of files.keys()) {
    for (let slash = path.lastIndexOf('/'); slash !== -1; slash = path.lastIndexOf('/', slash - 1)) {
      directories.add(path.slice(0, slash));
      if (slash === 0) throw new Refusal('TREE_UNSUPPORTED', 'candidate contains an absolute path');
    }
  }

  function visit(dir) {
    for (const bytes of readdirSync(join(repo, dir), { encoding: 'buffer' })) {
      const name = PATH_DECODER.decode(bytes);
      if (!dir && name === '.git') continue;
      const relative = dir ? `${dir}/${name}` : name;
      const path = join(repo, relative);
      const stat = lstatSync(path);
      if (stat.isDirectory() && directories.has(relative)) {
        visit(relative);
        continue;
      }
      const entry = files.get(relative);
      if (!entry || !fileMatches(path, entry.mode, entry.oid, stat, buffer)) {
        throw new Refusal('TREE_DIRTY', 'worktree contains an unexpected or different path');
      }
      files.delete(relative);
    }
  }

  try {
    visit('');
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal('TREE_UNSUPPORTED', 'cannot read worktree paths or source bytes');
  }
  if (files.size) throw new Refusal('TREE_DIRTY', 'worktree is missing candidate paths');
}

// Environment names and on-disk Wrangler or local-dev credentials. This proves that no Cloudflare or IEEAI
// credential is reachable this way yet; ordering against the publisher's own secret loading stays a wiring duty.
function credentialSources(env, repo) {
  const found = Object.keys(env).filter((k) => CREDENTIAL_ENV.test(k));
  const home = env.HOME || homedir();
  const configs = [
    join(home, '.wrangler', 'config', 'default.toml'),
    join(home, 'Library', 'Preferences', '.wrangler', 'config', 'default.toml'),
    join(env.XDG_CONFIG_HOME || join(home, '.config'), '.wrangler', 'config', 'default.toml'),
  ];
  for (const path of configs) if (existsSync(path)) found.push(`wrangler-login:${path}`);
  if (repo && existsSync(join(repo, '.dev.vars'))) found.push('repo:.dev.vars');
  return found;
}

function readApproval(path, expectedDigest) {
  if (!expectedDigest || !DIGEST.test(expectedDigest)) {
    throw new Refusal('EXCEPTION_INVALID', 'approval digest from release custody (--approval-sha256) is required');
  }
  let bytes;
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > APPROVAL_MAX_BYTES) throw new Error('not a small regular file');
      const buffer = Buffer.allocUnsafe(stat.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const count = readSync(fd, buffer, offset, buffer.length - offset, null);
        if (count === 0) break;
        offset += count;
      }
      const after = fstatSync(fd);
      if (offset !== stat.size || after.size !== stat.size ||
          after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) {
        throw new Error('approval file changed');
      }
      bytes = buffer.subarray(0, offset);
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new Refusal('EXCEPTION_INVALID', 'approval file missing, not a regular file, or too large');
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== expectedDigest) throw new Refusal('EXCEPTION_NOT_BOUND', `approval sha256 ${digest} differs from the custody digest`);
  let a;
  try { a = JSON.parse(bytes.toString('utf8')); } catch { throw new Refusal('EXCEPTION_INVALID', 'approval not JSON'); }
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Refusal('EXCEPTION_INVALID', 'approval not an object');
  return { a, digest };
}

function checkException(path, expectedDigest, ctx, nowIso) {
  const { a, digest } = readApproval(path, expectedDigest);
  const extra = Object.keys(a).filter((k) => !APPROVAL_FIELDS.includes(k));
  if (extra.length) throw new Refusal('EXCEPTION_INVALID', `unknown fields ${extra.join(',')}`);
  for (const f of APPROVAL_FIELDS) if (typeof a[f] !== 'string' || !a[f].trim()) throw new Refusal('EXCEPTION_INVALID', `field ${f} missing`);
  if (a.candidate_sha !== ctx.candidateSha) throw new Refusal('EXCEPTION_NOT_BOUND', 'approval candidate_sha differs from candidate');
  if (a.serving_sha !== ctx.servingSha) throw new Refusal('EXCEPTION_NOT_BOUND', 'approval serving_sha differs from serving');
  for (const f of ['approved_at', 'expires_at', 'reconciliation_due']) {
    if (!ISO_UTC.test(a[f]) || Number.isNaN(Date.parse(a[f]))) throw new Refusal('EXCEPTION_INVALID', `${f} must be UTC ISO-8601 ending in Z`);
  }
  const now = Date.parse(nowIso), at = Date.parse(a.approved_at), exp = Date.parse(a.expires_at), due = Date.parse(a.reconciliation_due);
  if (at > now) throw new Refusal('EXCEPTION_INVALID', 'approved_at is in the future');
  if (exp <= at) throw new Refusal('EXCEPTION_INVALID', 'expires_at must be after approved_at');
  if (exp - at > APPROVAL_MAX_WINDOW_MS) throw new Refusal('EXCEPTION_INVALID', 'approval window exceeds 24 hours');
  if (now >= exp) throw new Refusal('EXCEPTION_EXPIRED', `expired at ${a.expires_at}`);
  if (due <= now) throw new Refusal('EXCEPTION_INVALID', 'reconciliation_due already passed');
  if (due - at > RECONCILIATION_MAX_MS) throw new Refusal('EXCEPTION_INVALID', 'reconciliation_due is more than 7 days after approval');
  return { a, digest };
}

export function runGuard(opts, env = process.env, nowIso = new Date().toISOString()) {
  const result = {
    guard: 'f1090-publish-ancestry-guard', version: 5, checked_at: nowIso,
    repo: opts.repo ?? null, canonical_ref: CANONICAL_REF,
    canonical_main_sha: null, expected_main_sha: opts.mainSha ?? null,
    serving_sha: opts.servingSha ?? null, candidate_sha: opts.candidateSha ?? null, head_sha: null,
    merge_base_serving_candidate: null, relation: null,
    decision: 'REFUSED', mode: null, refusal: null, exception: null,
  };
  try {
    // 0. ordering: credentials must not be reachable yet.
    const leaked = credentialSources(env, opts.repo);
    if (leaked.length) throw new Refusal('CREDENTIALS_PRESENT', `guard must run before credentials are loaded; found ${leaked.join(',')}`);
    if (opts.canonicalRef !== undefined && opts.canonicalRef !== CANONICAL_REF) {
      throw new Refusal('REVISION_UNKNOWN', `canonical ref is fixed to ${CANONICAL_REF}`);
    }
    if (!opts.repo) throw new Refusal('REVISION_UNKNOWN', '--repo required');
    requireSha('main-sha', opts.mainSha);
    requireSha('serving-sha', opts.servingSha);
    requireSha('candidate-sha', opts.candidateSha);

    // 1. full, self-contained history only.
    if (git(opts.repo, ['rev-parse', '--is-shallow-repository']) !== 'false') throw new Refusal('SHALLOW', 'repository is shallow');
    const commonDir = gitPath(opts.repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    // The checks below read files under this path, so it must be the store Git itself uses.
    if (!isDirectory(commonDir) || !isDirectory(join(commonDir, 'objects'))) {
      throw new Refusal('GIT_ERROR', 'common directory or its object store not found at the path Git printed');
    }
    if (existsSync(join(commonDir, 'info', 'grafts'))) throw new Refusal('SHALLOW', 'grafts file present');
    if (git(opts.repo, ['for-each-ref', 'refs/replace/'])) throw new Refusal('SHALLOW', 'replace refs present');
    // Objects must come from this repository's own store. The fixed Git environment already drops alternates
    // named by the caller's environment; an alternates file would borrow objects from a store outside this checkout.
    if (lstatSync(join(commonDir, 'objects', 'info', 'alternates'), { throwIfNoEntry: false })) {
      throw new Refusal('OBJECT_ALTERNATES', 'objects/info/alternates present; history is not self-contained');
    }
    if (promisorConfig(opts.repo)) throw new Refusal('PARTIAL_CLONE', 'partial or promisor clone; objects could be fetched lazily');

    // 2. fresh canonical main.
    const main = git(opts.repo, ['rev-parse', '--verify', '--end-of-options', `${CANONICAL_REF}^{commit}`], { allowFail: true });
    if (!main) throw new Refusal('REVISION_UNKNOWN', `canonical ref ${CANONICAL_REF} does not resolve`);
    result.canonical_main_sha = main;
    if (main !== opts.mainSha) throw new Refusal('MAIN_STALE', `local ${CANONICAL_REF}=${main} but fresh readback=${opts.mainSha}`);

    // 3. serving + candidate exist.
    requireCommit(opts.repo, 'serving', opts.servingSha);
    requireCommit(opts.repo, 'candidate', opts.candidateSha);

    // 4. the tree that will be published is exactly the candidate.
    const head = git(opts.repo, ['rev-parse', '--verify', 'HEAD^{commit}'], { allowFail: true });
    result.head_sha = head;
    if (head !== opts.candidateSha) throw new Refusal('TREE_NOT_CANDIDATE', `checked-out HEAD ${head} is not candidate ${opts.candidateSha}`);
    const worktree = gitPath(opts.repo, ['rev-parse', '--show-toplevel']);
    const root = realpathSync(opts.repo);
    if (realpathSync(worktree) !== root) {
      throw new Refusal('TREE_NOT_CANDIDATE', 'repository path is not the Git worktree root');
    }
    const entries = candidateEntries(root, opts.candidateSha);
    requireCandidateIndex(root, opts.candidateSha, entries);
    requireCandidateFiles(root, entries);

    result.merge_base_serving_candidate = git(opts.repo, ['merge-base', opts.servingSha, opts.candidateSha], { allowFail: true });
    const sc = isAncestor(opts.repo, opts.servingSha, opts.candidateSha);
    const cs = isAncestor(opts.repo, opts.candidateSha, opts.servingSha);
    result.relation = sc && cs ? 'EQUAL' : sc ? 'DESCENDANT' : cs ? 'STALE_ROLLBACK' : 'DIVERGED';
    const candidateIsMain = opts.candidateSha === main;

    if (candidateIsMain && sc) {
      result.decision = 'PASS'; result.mode = 'NORMAL';
      return result;
    }
    const why = !candidateIsMain
      ? new Refusal('CANDIDATE_NOT_MAIN', `candidate ${opts.candidateSha} is not canonical main ${main}`)
      : result.relation === 'STALE_ROLLBACK'
        ? new Refusal('STALE_ROLLBACK', 'candidate is an ancestor of serving; publishing would remove live behaviour')
        : new Refusal('DIVERGED', `serving ${opts.servingSha} is not contained in candidate; reconcile serving into main first`);
    if (!opts.exception) throw why;

    const { a, digest } = checkException(opts.exception, opts.approvalSha256, opts, nowIso);
    result.decision = 'PASS'; result.mode = 'EXCEPTIONAL';
    result.exception = {
      approval_id: a.approval_id, approval_sha256: digest, approved_by: a.approved_by, approved_at: a.approved_at,
      expires_at: a.expires_at, reason: a.reason, normal_refusal: why.code,
      reconciliation: { status: 'OWED', owner: a.reconciliation_owner, due: a.reconciliation_due,
        requirement: `merge ${opts.candidateSha} into ${CANONICAL_REF} (or prove equivalent) so the next normal publish passes; next normal preflight refuses until then` },
    };
    return result;
  } catch (e) {
    result.decision = 'REFUSED';
    result.refusal = e instanceof Refusal ? { code: e.code, detail: e.detail } : { code: 'INTERNAL_ERROR', detail: 'unexpected guard error' };
    return result;
  }
}

export function main(argv, env = process.env) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return 64;
  }
  const r = runGuard(opts, env);
  process.stdout.write(JSON.stringify(r) + '\n');
  return r.decision === 'PASS' ? 0 : 2;
}

if (typeof import.meta.main !== 'boolean') {
  throw new Error('The guard requires a Node runtime with import.meta.main (Node 24.2 or later on Node 24)');
}
if (import.meta.main) process.exitCode = main(process.argv.slice(2));

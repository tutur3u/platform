// Offline synthetic-repo tests for the F-1090 ancestry guard. No network, no providers.
// S1-S8 cover the first review. R1-R4 cover the second review. T1-T2 cover the third review.
// U1-U2 cover the fourth review.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as guard from './publish-ancestry-guard.mjs';

const { runGuard } = guard;
const HERE = dirname(fileURLToPath(import.meta.url));
const GUARD = join(HERE, 'publish-ancestry-guard.mjs');
const ENV = { PATH: process.env.PATH, HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-05T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-05T00:00:00Z' };
const NOW = '2026-12-05T12:00:00Z';
let root, repo, home, S = {};
const trees = new Map();

const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(msg) { writeFileSync(join(repo, 'f.txt'), msg + '\n'); g(repo, 'add', 'f.txt'); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); }
// A clean detached worktree at `sha`, so the checked-out tree is exactly that candidate.
function at(sha) {
  if (!trees.has(sha)) {
    const path = join(root, `wt-${sha.slice(0, 12)}`);
    g(repo, 'worktree', 'add', '-q', '--detach', path, sha);
    trees.set(sha, path);
  }
  return trees.get(sha);
}

before(() => {
  root = mkdtempSync(join(process.env.GUARD_TMP ?? tmpdir(), 'f1090-'));
  home = join(root, 'home'); mkdirSync(home);
  repo = join(root, 'canon'); mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  S.base = commit('base');
  S.serving = commit('serving');          // live today, on main
  S.mainTip = commit('normal descendant'); // fresh main
  g(repo, 'checkout', '-q', '-b', 'release/side', S.serving);
  S.sideRelease = commit('exceptional release off main'); // like 2520f23
  g(repo, 'checkout', '-q', '-b', 'other', S.base);
  S.divergent = commit('divergent');
  g(repo, 'checkout', '-q', 'main');
});
after(() => rmSync(root, { recursive: true, force: true }));

const base = () => ({ repo, canonicalRef: 'refs/heads/main', mainSha: S.mainTip, servingSha: S.serving, candidateSha: S.mainTip });
const run = (o, env = {}) => runGuard({ ...base(), ...o }, { HOME: home, ...env }, NOW);
const cliEnv = () => ({ PATH: process.env.PATH, HOME: home });
const cli = (file, args) => spawnSync(process.execPath, [file, ...args], { env: cliEnv(), encoding: 'utf8' });

function approval(over = {}, { raw } = {}) {
  const path = join(root, `appr-${Math.random().toString(36).slice(2)}.json`);
  const body = raw ?? JSON.stringify({ approval_id: 'SYNTH-1', approved_by: 'owner (synthetic)', approved_at: '2026-12-05T10:00:00Z',
    expires_at: '2026-12-05T14:00:00Z', candidate_sha: S.sideRelease, serving_sha: S.serving, reason: 'event-day link fix',
    reconciliation_owner: 'release owner', reconciliation_due: '2026-12-06T12:00:00Z', ...over });
  writeFileSync(path, body);
  return { exception: path, approvalSha256: createHash('sha256').update(body).digest('hex') };
}
const side = (o = {}) => run({ repo: at(S.sideRelease), candidateSha: S.sideRelease, ...o });

test('normal descendant of serving at fresh main passes with exact ids', () => {
  const r = run({});
  assert.equal(r.decision, 'PASS'); assert.equal(r.mode, 'NORMAL'); assert.equal(r.relation, 'DESCENDANT');
  assert.equal(r.canonical_main_sha, S.mainTip); assert.equal(r.serving_sha, S.serving); assert.equal(r.merge_base_serving_candidate, S.serving);
});

test('re-publish of exactly serving source passes as EQUAL', () => {
  const r = run({ servingSha: S.mainTip });
  assert.equal(r.decision, 'PASS'); assert.equal(r.relation, 'EQUAL');
});

test('serving off-main release (diverged from main) refuses normal publish', () => {
  const r = run({ servingSha: S.sideRelease });
  assert.equal(r.decision, 'REFUSED'); assert.equal(r.refusal.code, 'DIVERGED'); assert.equal(r.relation, 'DIVERGED');
});

test('divergent candidate refuses', () => {
  const r = run({ repo: at(S.divergent), candidateSha: S.divergent });
  assert.equal(r.refusal.code, 'CANDIDATE_NOT_MAIN'); assert.equal(r.relation, 'DIVERGED');
});

test('stale rollback (main behind serving) refuses', () => {
  assert.equal(run({ mainSha: S.base, candidateSha: S.base }).refusal.code, 'MAIN_STALE');
  const tip = g(repo, 'rev-parse', 'main');
  g(repo, 'update-ref', 'refs/heads/main', S.base);
  try {
    const r = run({ repo: at(S.base), mainSha: S.base, candidateSha: S.base });
    assert.equal(r.refusal.code, 'STALE_ROLLBACK'); assert.equal(r.relation, 'STALE_ROLLBACK');
  } finally { g(repo, 'update-ref', 'refs/heads/main', tip); }
});

test('stale local main vs fresh readback refuses', () => {
  assert.equal(run({ mainSha: S.serving, candidateSha: S.serving }).refusal.code, 'MAIN_STALE');
});

test('unknown / abbreviated / missing revisions refuse', () => {
  assert.equal(run({ servingSha: S.serving.slice(0, 8) }).refusal.code, 'REVISION_UNKNOWN');
  assert.equal(run({ servingSha: undefined }).refusal.code, 'REVISION_UNKNOWN');
  assert.equal(run({ servingSha: 'f'.repeat(40) }).refusal.code, 'HISTORY_MISSING');
  assert.equal(run({ repo: undefined }).refusal.code, 'REVISION_UNKNOWN');
});

test('shallow clone refuses (missing history)', () => {
  const sh = join(root, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth', '1', '--no-local', `file://${repo}`, sh], { env: ENV, stdio: 'ignore' });
  assert.equal(run({ repo: sh }).refusal.code, 'SHALLOW');
});

test('clone lacking serving history refuses HISTORY_MISSING', () => {
  const part = join(root, 'partial');
  execFileSync('git', ['clone', '-q', '--single-branch', '-b', 'main', '--no-local', `file://${repo}`, part], { env: ENV, stdio: 'ignore' });
  assert.equal(run({ repo: part, servingSha: S.sideRelease }).refusal.code, 'HISTORY_MISSING');
});

test('replace refs refuse', () => {
  g(repo, 'replace', S.divergent, S.base);
  try { assert.equal(run({}).refusal.code, 'SHALLOW'); } finally { g(repo, 'replace', '-d', S.divergent); }
});

test('credentials already loaded refuse before any git work', () => {
  const r = run({}, { CLOUDFLARE_API_TOKEN: 'x' });
  assert.equal(r.refusal.code, 'CREDENTIALS_PRESENT'); assert.equal(r.canonical_main_sha, null);
});

test('separately approved exceptional release passes only when exactly bound', () => {
  const r = side(approval());
  assert.equal(r.decision, 'PASS'); assert.equal(r.mode, 'EXCEPTIONAL');
  assert.equal(r.exception.normal_refusal, 'CANDIDATE_NOT_MAIN'); assert.equal(r.exception.reconciliation.status, 'OWED');
  assert.equal(run({ repo: at(S.divergent), candidateSha: S.divergent, ...approval() }).refusal.code, 'EXCEPTION_NOT_BOUND');
  assert.equal(side(approval({ expires_at: '2026-12-05T11:00:00Z' })).refusal.code, 'EXCEPTION_EXPIRED');
  assert.equal(side(approval({ reconciliation_owner: '' })).refusal.code, 'EXCEPTION_INVALID');
  assert.equal(side({ ...approval(), exception: join(root, 'none.json') }).refusal.code, 'EXCEPTION_INVALID');
});

test('after exceptional release, next normal publish from main refuses until reconciled', () => {
  assert.equal(run({ servingSha: S.sideRelease }).refusal.code, 'DIVERGED');
  g(repo, 'merge', '-q', '--no-edit', '-X', 'theirs', 'release/side');
  const tip = g(repo, 'rev-parse', 'HEAD');
  const r2 = run({ servingSha: S.sideRelease, mainSha: tip, candidateSha: tip });
  assert.equal(r2.decision, 'PASS'); assert.equal(r2.relation, 'DESCENDANT');
  g(repo, 'reset', '-q', '--hard', S.mainTip);
});

test('CLI exit codes and one JSON line', () => {
  const tip = g(repo, 'rev-parse', 'main');
  const ok = cli(GUARD, ['--repo', repo, '--main-sha', tip, '--serving-sha', tip, '--candidate-sha', tip]);
  assert.equal(ok.status, 0); assert.equal(JSON.parse(ok.stdout).decision, 'PASS');
  const refused = cli(GUARD, ['--repo', repo, '--main-sha', tip, '--serving-sha', S.divergent, '--candidate-sha', tip]);
  assert.equal(refused.status, 2); assert.equal(JSON.parse(refused.stdout).decision, 'REFUSED');
});

// S1: the CLI must never exit 0 without running.
test('S1: CLI run from a symlinked path or a path with a space still runs and fails closed', () => {
  const real = join(root, 'real dir'); mkdirSync(real);
  copyFileSync(GUARD, join(real, 'publish-ancestry-guard.mjs'));
  const linked = join(root, 'linked'); symlinkSync(real, linked);
  const tip = g(repo, 'rev-parse', 'main');
  for (const file of [join(real, 'publish-ancestry-guard.mjs'), join(linked, 'publish-ancestry-guard.mjs')]) {
    const usage = cli(file, ['--bogus', 'x']);
    assert.notEqual(usage.status, 0, `usage error must not exit 0 from ${file}`);
    const refused = cli(file, ['--repo', repo, '--main-sha', tip, '--serving-sha', S.divergent, '--candidate-sha', tip]);
    assert.equal(refused.status, 2, `refusal must exit 2 from ${file}`);
    assert.equal(JSON.parse(refused.stdout).decision, 'REFUSED');
    const ok = cli(file, ['--repo', repo, '--main-sha', tip, '--serving-sha', tip, '--candidate-sha', tip]);
    assert.equal(ok.status, 0); assert.equal(JSON.parse(ok.stdout).candidate_sha, tip);
  }
});

// S2: time comes from the clock, never from the caller.
test('S2: the CLI refuses a caller-supplied --now, so time cannot be set back to revive an approval', () => {
  const tip = g(repo, 'rev-parse', 'main');
  const r = cli(GUARD, ['--repo', repo, '--main-sha', tip, '--serving-sha', tip, '--candidate-sha', tip, '--now', '2020-01-01T12:00:00Z']);
  assert.equal(r.status, 64);
  assert.equal(r.stdout, '');
  // The API keeps an explicit clock for tests only; the CLI always stamps the real time.
  const ok = cli(GUARD, ['--repo', repo, '--main-sha', tip, '--serving-sha', tip, '--candidate-sha', tip]);
  assert.ok(Math.abs(Date.parse(JSON.parse(ok.stdout).checked_at) - Date.now()) < 60_000);
});

// S3: "main" is not caller-selectable.
test('S3: canonical ref is pinned to refs/heads/main in the API and the CLI', () => {
  const api = run({ canonicalRef: 'refs/heads/release/side' });
  assert.equal(api.refusal?.code, 'REVISION_UNKNOWN');
  assert.equal(api.canonical_ref, 'refs/heads/main');
  const r = cli(GUARD, ['--repo', at(S.sideRelease), '--canonical-ref', 'refs/heads/release/side', '--main-sha', S.sideRelease,
    '--serving-sha', S.serving, '--candidate-sha', S.sideRelease]);
  assert.equal(r.status, 64);
});

// S4: an approval is trusted only through the release-custody digest, with strict bounded times.
test('S4: an approval needs the custody digest, and the result records it', () => {
  const a = approval();
  assert.equal(side({ exception: a.exception }).refusal.code, 'EXCEPTION_INVALID');
  assert.equal(side({ ...a, approvalSha256: 'e'.repeat(64) }).refusal.code, 'EXCEPTION_NOT_BOUND');
  const ok = side(a);
  assert.equal(ok.decision, 'PASS'); assert.equal(ok.exception.approval_sha256, a.approvalSha256);
});

test('S4: approval times are strict UTC ISO-8601 inside fixed windows', () => {
  const refuse = (over) => assert.equal(side(approval(over)).refusal?.code, 'EXCEPTION_INVALID', JSON.stringify(over));
  refuse({ approved_at: 'Dec 5 2026 10:00' });
  refuse({ expires_at: '2026-12-05 14:00:00' });
  refuse({ approved_at: '2026-12-05T10:00:00+07:00' });
  refuse({ approved_at: '2026-12-05T11:00:00Z', expires_at: '2026-12-05T10:30:00Z' });
  refuse({ approved_at: '2026-12-04T13:00:00Z', expires_at: '2026-12-05T14:00:00Z' });
  refuse({ reconciliation_due: '2099-01-01T00:00:00Z' });
  refuse({ extra: 'field' });
});

test('S4: a symlinked or oversized approval file is refused', () => {
  const a = approval();
  const link = join(root, 'appr-link.json'); symlinkSync(a.exception, link);
  assert.equal(side({ ...a, exception: link }).refusal.code, 'EXCEPTION_INVALID');
  const big = approval({ reason: 'x'.repeat(20_000) });
  assert.equal(side(big).refusal.code, 'EXCEPTION_INVALID');
});

// S5: the bytes that will be published are the candidate's.
test('S5: HEAD must be the candidate and the tree must be clean, ignored files included', () => {
  assert.equal(run({ repo: at(S.serving) }).refusal.code, 'TREE_NOT_CANDIDATE');
  const wt = at(S.mainTip);
  writeFileSync(join(wt, 'f.txt'), 'edited\n');
  assert.equal(run({ repo: wt }).refusal.code, 'TREE_DIRTY');
  g(wt, 'checkout', '-q', '--', 'f.txt');
  writeFileSync(join(wt, 'untracked.txt'), 'new\n');
  assert.equal(run({ repo: wt }).refusal.code, 'TREE_DIRTY');
  rmSync(join(wt, 'untracked.txt'));
  g(wt, 'config', 'core.excludesFile', join(root, 'excludes'));
  writeFileSync(join(root, 'excludes'), 'build/\n');
  mkdirSync(join(wt, 'build')); writeFileSync(join(wt, 'build', 'worker.js'), 'stale\n');
  assert.equal(run({ repo: wt }).refusal.code, 'TREE_DIRTY');
  rmSync(join(wt, 'build'), { recursive: true });
  assert.equal(run({ repo: wt }).decision, 'PASS');
});

// S6: credentials reachable on disk or under broader names also refuse.
test('S6: wrangler login state, .dev.vars and IEEAI or CF credential names refuse', () => {
  for (const env of [{ CF_ACCOUNT_ID: 'x' }, { CF_API_TOKEN: 'x' }, { IEEAI_ADMIN_VAULT_KEY: 'x' }, { IEEAI_ADMIN_APP_SECRET: 'x' },
    { IEEAI_ADMIN_SESSION_TOKEN: 'x' }, { CLOUDFLARE_ACCOUNT_ID: 'x' }, { WRANGLER_API_TOKEN: 'x' }]) {
    assert.equal(run({}, env).refusal?.code, 'CREDENTIALS_PRESENT', Object.keys(env)[0]);
  }
  for (const rel of [['.wrangler'], ['Library', 'Preferences', '.wrangler'], ['.config', '.wrangler']]) {
    const fake = mkdtempSync(join(root, 'home-'));
    mkdirSync(join(fake, ...rel, 'config'), { recursive: true });
    writeFileSync(join(fake, ...rel, 'config', 'default.toml'), 'oauth_token = "synthetic"\n');
    const r = run({}, { HOME: fake });
    assert.equal(r.refusal?.code, 'CREDENTIALS_PRESENT', rel.join('/'));
    assert.equal(r.canonical_main_sha, null);
  }
  const wt = at(S.mainTip);
  writeFileSync(join(wt, '.dev.vars'), 'IEEAI_ADMIN_VAULT_KEY=synthetic\n');
  try { assert.equal(run({ repo: wt }).refusal?.code, 'CREDENTIALS_PRESENT'); } finally { rmSync(join(wt, '.dev.vars')); }
});

// S7: one Git environment that cannot lazily fetch, and partial clones refuse.
test('S7: partial or promisor clones refuse, and every Git call shares one no-lazy-fetch environment', () => {
  const pc = join(root, 'promisor');
  execFileSync('git', ['-c', 'uploadpack.allowFilter=true', 'clone', '-q', '--no-local', '--filter=blob:none', `file://${repo}`, pc],
    { env: { ...ENV, GIT_CONFIG_PARAMETERS: "'uploadpack.allowfilter=true'" }, stdio: 'ignore' });
  assert.equal(run({ repo: pc }).refusal?.code, 'PARTIAL_CLONE');
  assert.equal(guard.GIT_ENV?.GIT_NO_LAZY_FETCH, '1');
  assert.equal(guard.GIT_ENV?.GIT_TERMINAL_PROMPT, '0');
  assert.equal(guard.GIT_ENV?.GIT_NO_REPLACE_OBJECTS, '1');
});

// S8: an exception never bypasses shallow, missing history or grafts.
test('S8: an exception never bypasses shallow history, missing history, stale main or grafts', () => {
  const sh = join(root, 'shallow-side');
  execFileSync('git', ['clone', '-q', '--depth', '1', '-b', 'release/side', '--no-local', `file://${repo}`, sh], { env: ENV, stdio: 'ignore' });
  assert.equal(run({ repo: sh, candidateSha: S.sideRelease, ...approval() }).refusal.code, 'SHALLOW');
  const part = join(root, 'main-only');
  execFileSync('git', ['clone', '-q', '--single-branch', '-b', 'main', '--no-local', `file://${repo}`, part], { env: ENV, stdio: 'ignore' });
  assert.equal(run({ repo: part, candidateSha: S.sideRelease, ...approval() }).refusal.code, 'HISTORY_MISSING');
  assert.equal(side({ mainSha: S.serving, ...approval() }).refusal.code, 'MAIN_STALE');
  const grafts = join(repo, '.git', 'info', 'grafts');
  mkdirSync(dirname(grafts), { recursive: true });
  writeFileSync(grafts, `${S.mainTip}\n`);
  try {
    assert.equal(run({}).refusal.code, 'SHALLOW');
    assert.equal(side(approval()).refusal.code, 'SHALLOW');
  } finally { rmSync(grafts); }
});

function cleanFixture() {
  const checkout = mkdtempSync(join(root, 'clean-'));
  g(checkout, 'init', '-q', '-b', 'main');
  mkdirSync(join(checkout, 'src'));
  writeFileSync(join(checkout, 'src', 'f.txt'), 'candidate\n');
  g(checkout, 'add', 'src/f.txt');
  g(checkout, 'commit', '-qm', 'candidate');
  const tip = g(checkout, 'rev-parse', 'HEAD');
  return { checkout, check: () => run({ repo: checkout, mainSha: tip, servingSha: tip, candidateSha: tip }) };
}

for (const flag of ['assume-unchanged', 'skip-worktree']) {
  test(`R1: a clean checkout with the ${flag} index flag refuses`, () => {
    const { checkout, check } = cleanFixture();
    assert.equal(check().decision, 'PASS');
    g(checkout, 'update-index', `--${flag}`, 'src/f.txt');
    assert.equal(check().refusal?.code, 'INDEX_UNSUPPORTED');
  });
}

test('R1: a sparse checkout refuses even when all tracked files are present', () => {
  const { checkout, check } = cleanFixture();
  g(checkout, 'sparse-checkout', 'set', '--cone', '--sparse-index', 'src');
  assert.ok(existsSync(join(checkout, 'src', 'f.txt')));
  assert.equal(check().refusal?.code, 'INDEX_UNSUPPORTED');
});

test('R1: the bytes on disk must match even when Git line-ending normalization agrees', () => {
  const { checkout } = cleanFixture();
  const converted = join(root, 'converted');
  g(root, 'clone', '-q', '-c', 'core.autocrlf=true', checkout, converted);
  assert.equal(readFileSync(join(converted, 'src', 'f.txt'), 'utf8'), 'candidate\r\n');
  const tip = g(converted, 'rev-parse', 'HEAD');
  assert.equal(run({ repo: converted, mainSha: tip, servingSha: tip, candidateSha: tip }).refusal?.code, 'TREE_DIRTY');
});

test('R1: a staged change refuses even if the disk bytes match the candidate again', () => {
  const { checkout, check } = cleanFixture();
  const file = join(checkout, 'src', 'f.txt');
  writeFileSync(file, 'staged\n');
  g(checkout, 'add', 'src/f.txt');
  writeFileSync(file, 'candidate\n');
  assert.equal(check().refusal?.code, 'TREE_DIRTY');
});

test('R1: exact executable files and symlinks pass, and losing the file mode refuses', () => {
  const { checkout } = cleanFixture();
  const name = 'src/command with\ttab';
  const path = join(checkout, name);
  writeFileSync(path, 'command\n', { mode: 0o755 });
  symlinkSync('command with\ttab', join(checkout, 'src', 'link'));
  g(checkout, 'add', '--', name, 'src/link');
  g(checkout, 'commit', '-qm', 'file modes');
  const tip = g(checkout, 'rev-parse', 'HEAD');
  const check = () => run({ repo: checkout, mainSha: tip, servingSha: tip, candidateSha: tip });
  assert.equal(check().decision, 'PASS');
  chmodSync(path, 0o644);
  assert.equal(check().refusal?.code, 'TREE_DIRTY');
});

test('R2: checking a clean tree never invokes a repo-local fsmonitor helper', () => {
  const { checkout, check } = cleanFixture();
  const hookDir = mkdtempSync(join(root, 'monitor-'));
  const hook = join(hookDir, 'monitor.sh');
  const marker = join(hookDir, 'monitor-ran');
  // The synthetic monitor reports that Git should examine all paths.
  writeFileSync(hook, '#!/bin/sh\n: > "$(dirname "$0")/monitor-ran"\nprintf "test-token\\000/\\000"\n', { mode: 0o700 });
  g(checkout, 'config', 'core.fsmonitorHookVersion', '2');
  g(checkout, 'config', 'core.fsmonitor', hook);
  assert.equal(check().decision, 'PASS');
  assert.equal(existsSync(marker), false);
});

test('R3: importing the guard from a wrapper with the same basename preserves the wrapper', () => {
  const wrapper = join(mkdtempSync(join(root, 'wrapper-')), 'publish-ancestry-guard.mjs');
  writeFileSync(wrapper, `import ${JSON.stringify(new URL('./publish-ancestry-guard.mjs', import.meta.url).href)};\nconsole.log('wrapper ran');\n`);
  const result = cli(wrapper, []);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'wrapper ran\n');
});

// T1: the complete staged index must equal the candidate, and intent-to-add entries are unsupported.
test('T1: an intent-to-add entry refuses when its path is absent and the disk matches the candidate', () => {
  const { checkout, check } = cleanFixture();
  assert.equal(check().decision, 'PASS');
  const extra = join(checkout, 'src', 'extra.txt');
  writeFileSync(extra, 'never committed\n');
  g(checkout, 'add', '--intent-to-add', 'src/extra.txt');
  rmSync(extra);
  // The disk is the candidate again, and Git lists the entry as an ordinary cached path.
  assert.match(g(checkout, 'ls-files', '-v'), /^H src\/extra\.txt$/m);
  assert.equal(check().refusal?.code, 'INDEX_UNSUPPORTED');
  g(checkout, 'rm', '-q', '--cached', 'src/extra.txt');
  assert.equal(check().decision, 'PASS');
});

test('T1: an intent-to-add entry standing in for a tracked empty file refuses', () => {
  const { checkout } = cleanFixture();
  writeFileSync(join(checkout, 'src', 'empty'), '');
  g(checkout, 'add', 'src/empty');
  g(checkout, 'commit', '-qm', 'empty file');
  const tip = g(checkout, 'rev-parse', 'HEAD');
  const check = () => run({ repo: checkout, mainSha: tip, servingSha: tip, candidateSha: tip });
  assert.equal(check().decision, 'PASS');
  const staged = g(checkout, 'ls-files', '--stage');
  g(checkout, 'rm', '-q', '--cached', 'src/empty');
  g(checkout, 'add', '--intent-to-add', 'src/empty');
  // The staged listing is unchanged: same path, mode and empty-blob id. Only the entry's flag differs.
  assert.equal(g(checkout, 'ls-files', '--stage'), staged);
  const result = check();
  assert.equal(result.decision, 'REFUSED');
  assert.equal(result.refusal.code, 'INDEX_UNSUPPORTED');
});

// T2: history is self-contained only when objects come from the repository's own store.
test('T2: a clone that borrows objects through an alternates file refuses', () => {
  const { checkout } = cleanFixture();
  const borrowed = join(root, 'borrowed');
  g(root, 'clone', '-q', '--shared', checkout, borrowed);
  assert.ok(existsSync(join(borrowed, '.git', 'objects', 'info', 'alternates')));
  const tip = g(borrowed, 'rev-parse', 'HEAD');
  assert.equal(run({ repo: borrowed, mainSha: tip, servingSha: tip, candidateSha: tip }).refusal?.code, 'OBJECT_ALTERNATES');
});

test('T2: an alternates file refuses even when empty, and removing it restores the pass', () => {
  const { checkout, check } = cleanFixture();
  const alternates = join(checkout, '.git', 'objects', 'info', 'alternates');
  mkdirSync(dirname(alternates), { recursive: true });
  writeFileSync(alternates, '');
  assert.equal(check().refusal?.code, 'OBJECT_ALTERNATES');
  rmSync(alternates);
  assert.equal(check().decision, 'PASS');
});

test('T2: alternates in the shared store refuse from a linked worktree, and an exception never bypasses them', () => {
  const alternates = join(repo, '.git', 'objects', 'info', 'alternates');
  mkdirSync(dirname(alternates), { recursive: true });
  assert.equal(run({ repo: at(S.mainTip) }).decision, 'PASS');
  assert.equal(side(approval()).decision, 'PASS');
  writeFileSync(alternates, '');
  try {
    assert.equal(run({ repo: at(S.mainTip) }).refusal?.code, 'OBJECT_ALTERNATES');
    assert.equal(side(approval()).refusal?.code, 'OBJECT_ALTERNATES');
  } finally { rmSync(alternates); }
});

// U1: paths Git prints are used byte for byte, so the history checks look where Git looks.
function historyFilesRefuse(store, check) {
  assert.equal(check().decision, 'PASS');
  const alternates = join(store, 'objects', 'info', 'alternates');
  mkdirSync(dirname(alternates), { recursive: true });
  writeFileSync(alternates, '');
  assert.equal(check().refusal?.code, 'OBJECT_ALTERNATES');
  rmSync(alternates);
  const grafts = join(store, 'info', 'grafts');
  mkdirSync(dirname(grafts), { recursive: true });
  writeFileSync(grafts, '');
  assert.equal(check().refusal?.code, 'SHALLOW');
  rmSync(grafts);
  assert.equal(check().decision, 'PASS');
}

const rawCommonDir = (cwd) => execFileSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
  { env: ENV, encoding: 'utf8' });
const STORE_SUFFIXES = [['a space', ' '], ['a tab', '\t'], ['a no-break space', '\u00a0'], ['a newline inside spaces', ' \n ']];
for (const [label, suffix] of STORE_SUFFIXES) {
  test(`U1: history files are found in a separate Git directory whose name ends in ${label}`, () => {
    const dir = mkdtempSync(join(root, 'store-'));
    const store = join(dir, `store${suffix}`);
    const checkout = join(dir, 'checkout');
    g(dir, 'init', '-q', '-b', 'main', '--separate-git-dir', store, checkout);
    writeFileSync(join(checkout, 'f.txt'), 'candidate\n');
    g(checkout, 'add', 'f.txt');
    g(checkout, 'commit', '-qm', 'candidate');
    assert.ok(rawCommonDir(checkout).endsWith(`/store${suffix}\n`));
    const tip = g(checkout, 'rev-parse', 'HEAD');
    historyFilesRefuse(store, () => run({ repo: checkout, mainSha: tip, servingSha: tip, candidateSha: tip }));
  });
}

test('U1: history files are found in a shared store whose name ends in a newline, from a linked worktree', () => {
  const { checkout } = cleanFixture();
  const dir = mkdtempSync(join(root, 'bare-'));
  const store = join(dir, 'bare\n');
  g(dir, 'clone', '-q', '--bare', checkout, store);
  const linked = join(dir, 'linked');
  execFileSync('git', ['--git-dir', store, 'worktree', 'add', '-q', '--detach', linked, 'main'], { env: ENV, stdio: 'ignore' });
  assert.ok(rawCommonDir(linked).endsWith('/bare\n\n'));
  const tip = g(linked, 'rev-parse', 'HEAD');
  historyFilesRefuse(store, () => run({ repo: linked, mainSha: tip, servingSha: tip, candidateSha: tip }));
});

test('U1: a checkout whose own name ends in whitespace and a newline passes and is still checked', () => {
  const dir = mkdtempSync(join(root, 'named-'));
  const checkout = join(dir, 'checkout \n');
  mkdirSync(checkout);
  g(checkout, 'init', '-q', '-b', 'main');
  writeFileSync(join(checkout, 'f.txt'), 'candidate\n');
  g(checkout, 'add', 'f.txt');
  g(checkout, 'commit', '-qm', 'candidate');
  const tip = g(checkout, 'rev-parse', 'HEAD');
  const check = () => run({ repo: checkout, mainSha: tip, servingSha: tip, candidateSha: tip });
  historyFilesRefuse(join(checkout, '.git'), check);
  writeFileSync(join(checkout, 'extra.txt'), 'new\n');
  assert.equal(check().refusal?.code, 'TREE_DIRTY');
});

// U2: anything other than one absolute, newline-terminated UTF-8 path from Git refuses.
test('U2: malformed or unverifiable common-directory output from Git refuses', () => {
  const { checkout, check } = cleanFixture();
  assert.equal(check().decision, 'PASS');
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { env: ENV, encoding: 'utf8' }).trim();
  const store = join(checkout, '.git');
  // A synthetic git that answers only the common-directory query itself and passes everything else through.
  const outputs = {
    'no trailing newline': `printf '%s' '${store}'`,
    'empty output': ':',
    'a relative path': `printf '%s\\n' '.git'`,
    'bytes that are not UTF-8': `printf '%s\\377\\n' '${store}'`,
    'a directory that does not exist': `printf '%s\\n' '${join(checkout, 'absent')}'`,
    'the real path with a space added at the end': `printf '%s\\n' '${store} '`,
  };
  const U2_DETAIL = {
    'no trailing newline': /malformed path/, 'empty output': /malformed path/, 'a relative path': /malformed path/,
    'bytes that are not UTF-8': /not UTF-8/, 'a directory that does not exist': /not found at the path Git printed/,
    'the real path with a space added at the end': /not found at the path Git printed/,
  };
  const saved = process.env.PATH;
  try {
    for (const [label, print] of Object.entries(outputs)) {
      const bin = mkdtempSync(join(root, 'fakegit-'));
      writeFileSync(join(bin, 'git'),
        `#!/bin/sh\nfor a in "$@"; do [ "$a" = "--git-common-dir" ] && { ${print}; exit 0; }; done\nexec '${realGit}' "$@"\n`, { mode: 0o700 });
      process.env.PATH = `${bin}:${saved}`;
      const result = check();
      assert.equal(result.decision, 'REFUSED', label);
      assert.equal(result.refusal.code, 'GIT_ERROR', label);
      assert.match(result.refusal.detail, U2_DETAIL[label], label);
    }
  } finally { process.env.PATH = saved; }
  assert.equal(check().decision, 'PASS');
});

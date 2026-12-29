// Used by both the installed pre-push guard and the single integration writer.
// Fail closed on incomplete API pages, skipped verdicts and ambiguous evidence.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

const repository = 'tutur3u/platform';
const sha = /^[a-f0-9]{40}$/u;
const gated =
  /^(?:\.github\/|\.githooks\/|\.git(?:attributes|modules)$|\.gitleaks|\.npmrc$|\.node-version$|packages\/typescript-config\/|bun\.lockb?$|bunfig\.toml$|patches\/|tuturuuu(?:\.ci)?\.ts$|apps\/(?:database|workspace-secrets)\/|packages\/(?:payment|payment-core|vault-crypto|session)\/|packages\/sdk\/src\/cli\/git-guard|scripts\/(?:ci\/|turbo-|run-|host-tools\.js$|paused-runtimes\.js$|public-schema-guard\/|check-public-schema-objects|pre-push))|\.sql$|(?:^|\/)(?:package\.json|turbo\.json|(?:vite|vitest|jest)\.[^/]+|type-check\.[cm]?js|tsconfig(?:\.[^/]*)?\.json)$|(?:^|[./_-])(?:auth|authz|(?:re)?authenticat[a-z]*|(?:un)?authoriz[a-z]*|encrypt[a-z]*|decrypt[a-z]*|credentials?|signers?|sign-in|signin|logins?|signups?|logouts?|oauth|sso|passkeys?|passwords?|otp|totp|mfa|sessions?|permissions?|authorizations?|roles?|rls|csrf|middlewares?|proxies|proxy|security|pay|payments?|billing|checkouts?|credits?|wallets?|payrolls?|subscriptions?|crypto|encryption|vaults?|secrets?|api-keys?|migrations?)(?:[./_-]|$)/iu;

function range(base, head, git) {
  assert.match(base, sha);
  assert.match(head, sha);
  const rows = git([
    'rev-list',
    '--parents',
    '--max-count=11',
    base + '..' + head,
  ])
    .trim()
    .split('\n')
    .reverse();
  assert(rows.length <= 10, 'Landing batch exceeds ten commits');
  let parent = base;
  const commits = rows.map((row) => {
    const [id, previous, extra] = row.split(' ');
    assert(
      sha.test(id) && previous === parent && !extra,
      'Expected a linear batch based on main'
    );
    parent = id;
    return id;
  });
  assert.equal(parent, head);
  return commits;
}

function paths(git, before, after) {
  return git(['diff', '--no-renames', '--name-only', '-z', before, after, '--'])
    .split('\0')
    .filter(Boolean);
}

export function verifyLandingRange({ base, head, git }) {
  let previous = base;
  for (const id of range(base, head, git)) {
    const identity = git(['show', '-s', '--format=%an <%ae>%n%cn <%ce>', id]);
    const author = 'vhpx <contact@vohoangphuc.com>';
    assert.equal(
      identity.trimEnd(),
      author + '\n' + author,
      'Unexpected author or committer'
    );
    const files = paths(git, previous, id);
    assert(
      files.length &&
        files.length < 300 &&
        !files.some((file) => gated.test(file)),
      'Empty or gated change requires separate review'
    );
    previous = id;
  }
  return true;
}

function approval(source) {
  const { homedir, uid } = userInfo();
  const dir = join(homedir, '.tuturuuu', 'landing', 'approvals');
  const file = join(dir, source + '.json');
  const folder = lstatSync(dir);
  const info = lstatSync(file);
  assert(
    folder.isDirectory() &&
      folder.uid === uid &&
      (folder.mode & 0o077) === 0 &&
      info.isFile() &&
      info.uid === uid &&
      (info.mode & 0o077) === 0 &&
      info.nlink === 1,
    'Expected a private writer approval'
  );
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function checkReview(record, source, candidate, git) {
  assert.match(source, sha);
  assert.match(candidate, sha);
  const [parent, tree] = git(['show', '-s', '--format=%P%n%T', source])
    .trim()
    .split('\n');
  assert(
    sha.test(parent) &&
      sha.test(tree) &&
      record.commit === source &&
      record.base === parent &&
      record.tree === tree,
    'Wrong reviewed commit, parent or tree'
  );
  const { owner, reviewer, receipt, expiresAt } = record;
  assert(
    [owner, reviewer, receipt, expiresAt].every(
      (value) => typeof value === 'string' && value.trim()
    ) &&
      owner.trim().toLowerCase() !== reviewer.trim().toLowerCase() &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u.test(expiresAt) &&
      Date.parse(expiresAt) > Date.now() &&
      record.approved === true &&
      record.risk === 'routine' &&
      Array.isArray(record.holds) &&
      !record.holds.length,
    'Missing, expired, held or non-independent review'
  );
  if (source === candidate) return;
  const previous = git(['rev-parse', candidate + '^']).trim();
  const touched = new Set(paths(git, parent, source));
  assert(
    !paths(git, parent, previous).some(
      (file) => touched.has(file) || gated.test(file)
    ),
    'Overlapping or gated upstream changes require renewed review'
  );
  // Compare every changed path, mode and complete pre/post blob, including binary files.
  const changes = (a, b) =>
    git(['diff', '--no-renames', '--raw', '--no-abbrev', '-z', a, b, '--']);
  assert.equal(
    changes(parent, source),
    changes(previous, candidate),
    'Reviewed changes differ'
  );
  const message = (id) => git(['show', '-s', '--format=%B', id]);
  assert.equal(message(source), message(candidate), 'Reviewed message changed');
}

export function verifyLandingApprovals({ base, head, git }) {
  const originals = (process.env.TTR_LANDING_SOURCES ?? '').split(',');
  const commits = range(base, head, git);
  assert(
    originals.length === commits.length &&
      new Set(originals).size === commits.length,
    'Expected one reviewed source per commit'
  );
  for (const [i, original] of originals.entries()) {
    assert.match(original, sha);
    checkReview(approval(original), original, commits[i], git);
  }
  return true;
}

function page(data, key) {
  const items = data[key];
  assert(
    Array.isArray(items) &&
      items.length === data.total_count &&
      items.length < 100,
    'Incomplete ' + key
  );
  return items;
}

const sameRepo = (repo) =>
  repo?.full_name === repository && repo.id === 536896722;
const success = (item) =>
  item.status === 'completed' && item.conclusion === 'success';
const id = (value) => Number.isSafeInteger(value) && value > 0;

// api receives a path relative to repos/tutur3u/platform. Only an absent or
// still-running workflow returns false. Invalid or failed evidence throws.
// The gh wrapper can cache relative Actions and check-run paths. Both the
// writer and the installed hook need live evidence, even on a retry.
export function readLandingEvidence(path, run = spawnSync) {
  const result = run(
    'gh',
    [
      'api',
      '--hostname',
      'github.com',
      'https://api.github.com/repos/' + repository + '/' + path,
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  assert(
    result.status === 0 && !result.error && !result.stderr?.trim(),
    'Live landing evidence unavailable'
  );
  return JSON.parse(result.stdout);
}

export function verifyLanding({ base, head, api = readLandingEvidence }) {
  assert.match(base, sha);
  assert.match(head, sha);
  const branch = 'land/' + base + '-' + head;
  const ref = api('git/ref/heads/' + branch);
  assert(
    ref.ref === 'refs/heads/' + branch &&
      ref.object.type === 'commit' &&
      ref.object.sha === head,
    'Missing or changed landing branch'
  );
  const query =
    '?event=push&branch=' +
    encodeURIComponent(branch) +
    '&head_sha=' +
    head +
    '&per_page=100';
  const runs = new Set();
  const suites = new Set();
  for (const [file, label] of [
    ['turbo-unit-tests.yaml', 'Test'],
    ['type-check.yaml', 'Types'],
  ]) {
    const rows = page(
      api('actions/workflows/' + file + '/runs' + query),
      'workflow_runs'
    );
    if (!rows.length) continue;
    const [run] = rows;
    assert(
      rows.length === 1 &&
        run.head_sha === head &&
        run.head_branch === branch &&
        run.path === '.github/workflows/' + file &&
        run.event === 'push' &&
        run.run_attempt === 1 &&
        run.actor?.login === 'vhpx' &&
        run.actor.id === 81307469 &&
        run.actor.type === 'User' &&
        sameRepo(run.repository) &&
        sameRepo(run.head_repository) &&
        id(run.id) &&
        id(run.check_suite_id),
      'Invalid or duplicate landing run for ' + file
    );
    if (
      ['queued', 'in_progress', 'pending', 'waiting', 'requested'].includes(
        run.status
      ) &&
      run.conclusion === null
    )
      continue;
    assert(
      success(run) &&
        Date.parse(run.created_at) <= Date.parse(run.updated_at) &&
        !runs.has(run.id) &&
        !suites.has(run.check_suite_id),
      'Failed or ambiguous ' + label + ' workflow'
    );
    const name = 'Queue verdict: ' + label;
    const jobs = page(
      api('actions/runs/' + run.id + '/attempts/1/jobs?per_page=100'),
      'jobs'
    ).filter((job) => job.name === name);
    const checks = page(
      api(
        'check-suites/' +
          run.check_suite_id +
          '/check-runs?filter=all&per_page=100&check_name=' +
          encodeURIComponent(name)
      ),
      'check_runs'
    );
    const [job] = jobs;
    const [check] = checks;
    assert(
      jobs.length === 1 &&
        checks.length === 1 &&
        check.name === name &&
        success(job) &&
        success(check) &&
        job.run_id === run.id &&
        job.head_sha === head &&
        check.head_sha === head &&
        check.app?.id === 15368 &&
        check.check_suite?.id === run.check_suite_id &&
        id(check.id) &&
        job.check_run_url ===
          'https://api.github.com/repos/' +
            repository +
            '/check-runs/' +
            check.id &&
        Date.parse(run.created_at) <= Date.parse(job.completed_at) &&
        Date.parse(run.created_at) <= Date.parse(check.completed_at),
      'Unproven ' + name
    );
    runs.add(run.id);
    suites.add(run.check_suite_id);
  }
  return runs.size === 2;
}

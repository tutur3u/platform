import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  assertGitHubAncestor,
  githubApi,
} from '../../../scripts/ci/independent-release-ci.mjs';
import { workspaceClosure } from '../../../scripts/ci/release-relevant-ci.mjs';

const repo = 'tutur3u/platform';
const api = 'repos/' + repo;
const app = 'apps/easy-learning-center-react-native';
const workflow = '.github/workflows/easy-parent-app-build.yaml';
const sha = /^[0-9a-f]{40}$/u;
export function checkHold(value, now = Date.now()) {
  if (!value) return false;
  const { reason, until } = JSON.parse(value);
  assert.ok(typeof reason === 'string' && reason.trim(), 'Missing hold reason');
  assert.match(until, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u);
  assert.equal(new Date(until).toISOString(), until.replace('Z', '.000Z'));
  return now < Date.parse(until);
}

// An artifact is only an index. A compile job could manufacture one. Require
// the matching successful upload job and step in this workflow on this main.
export function receipt(number, initial, get) {
  assert.match(number, /^[1-9]\d{0,8}$/u);
  const name = 'easy-ios-receipt-' + number;
  const list = get('actions/artifacts?name=' + name + '&per_page=2');
  if (list.total_count === 0 && list.artifacts.length === 0) {
    // One operator-verified legacy delivery, pinned by a repository administrator.
    assert.match(
      initial ?? '',
      /^[1-9]\d{0,8}:[a-f0-9]{40}$/u,
      'Missing EASY receipt for Apple build ' + number
    );
    const [build, source] = initial.split(':');
    assert.equal(build, number, 'Apple and EASY bootstrap receipt disagree');
    return source;
  }
  assert.equal(list.total_count, 1, 'Ambiguous EASY receipt');
  assert.equal(list.artifacts.length, 1);
  const [artifact] = list.artifacts;
  assert.equal(artifact.name, name);
  assert.equal(artifact.expired, false);
  const id = artifact.workflow_run.id;
  assert.ok(Number.isSafeInteger(id) && id > 0);
  const run = get('actions/runs/' + id);
  assert.equal(run.id, id);
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.path, workflow);
  assert.ok(['push', 'schedule', 'workflow_dispatch'].includes(run.event));
  assert.equal(run.head_sha, artifact.workflow_run.head_sha);
  assert.match(run.head_sha, sha);
  assert.ok(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
  // Failed Android checks may have been rerun after a successful iOS upload.
  const prefix = 'EASY TestFlight ' + number + ' ';
  const completions = new Set();
  for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
    const { jobs, total_count: count } = get(
      'actions/runs/' + id + '/attempts/' + attempt + '/jobs?per_page=100'
    );
    assert.equal(jobs.length, count, 'Incomplete EASY job list');
    // A partial retry copies completed jobs with new IDs but keeps step times.
    for (const job of jobs) {
      if (!job.name.startsWith(prefix) || job.conclusion !== 'success')
        continue;
      for (const step of job.steps) {
        if (
          step.name !== 'Upload to internal TestFlight' ||
          step.conclusion !== 'success'
        )
          continue;
        assert.equal(job.name.slice(prefix.length), run.head_sha);
        assert.match(step.completed_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u);
        completions.add(step.completed_at);
      }
    }
  }
  assert.equal(completions.size, 1, 'Missing unique successful EASY upload');
  return run.head_sha;
}

// Follow Bun's nested resolution keys as well as transitive workspace links.
// A lock change in another product alone must not consume a build number.
export function inputs(lock) {
  const closure = workspaceClosure(
    app,
    new Map(Object.entries(lock.workspaces))
  );
  const paths = new Set(closure);
  const used = new Map();
  const pending = closure.map((dir) => [
    lock.workspaces[dir].name,
    lock.workspaces[dir],
  ]);
  while (pending.length) {
    const [parent, manifest] = pending.pop();
    const deps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    };
    for (const dep of Object.keys(deps)) {
      let scope = parent;
      let key = dep;
      while (scope) {
        if (Object.hasOwn(lock.packages, scope + '/' + dep)) {
          key = scope + '/' + dep;
          break;
        }
        scope = scope.replace(/(?:^|\/)(?:@[^/]+\/)?[^/]+$/u, '');
      }
      if (used.has(key)) continue;
      const entry = lock.packages[key];
      if (!entry) {
        assert.ok(
          !manifest.dependencies?.[dep] && !manifest.devDependencies?.[dep],
          'Missing locked dependency ' + dep
        );
        continue;
      }
      assert.ok(Array.isArray(entry) && typeof entry[0] === 'string');
      used.set(key, entry);
      const patch = lock.patchedDependencies?.[entry[0]];
      if (patch) paths.add(patch);
      if (entry[2]) pending.push([key, entry[2]]);
    }
  }
  return {
    paths: [...paths].sort(),
    packages: [...used].sort(([a], [b]) => a.localeCompare(b)),
  };
}

// Files outside the EASY workspace closure that build or admit a signed file.
export const signingFiles = [
  workflow,
  '.github/actions/select-xcode-ios-sdk',
  '.github/actions/setup-bun-with-retry',
  '.node-version',
  '.npmrc',
  'bunfig.toml',
  'package.json',
  'scripts/ci/independent-release-ci.mjs',
  'scripts/ci/lockfile-workspace-delta.ts',
  'scripts/ci/release-relevant-ci.mjs',
  'scripts/ci/run-with-backoff.sh',
  'scripts/ci/setup-bun-with-backoff.sh',
  'scripts/ci/vitest-release-inputs.mjs',
  'scripts/ci/workflow-release-admission.mjs',
  // Runs on every install.
  'scripts/install-git-hooks.js',
];

// The compare endpoint truncates files at 300. Never treat a truncated list
// as evidence that a path did not change.
const admissionFiles = new Set([
  app + '/distribution/admit.mjs',
  app + '/distribution/branch-ci.mjs',
  app + '/distribution/train.mjs',
]);

export function affected(
  base,
  source,
  current,
  compare,
  previous,
  wideDiff,
  receiptOnly = false
) {
  if (base === source) return false;
  const { files, status, merge_base_commit: merge } = compare(base, source);
  assert.equal(status, 'ahead');
  assert.equal(merge.sha, base);
  assert.ok(
    Array.isArray(files) && files.length <= 300,
    'Incomplete EASY comparison'
  );
  const now = inputs(current);
  const names =
    files.length === 300
      ? wideDiff([...now.paths, 'bun.lock'])
      : files.flatMap((file) => {
          assert.ok(typeof file.filename === 'string' && file.filename);
          if (file.status === 'renamed') assert.ok(file.previous_filename);
          return [file.filename, file.previous_filename].filter(Boolean);
        });
  if (
    names.some(
      (name) =>
        !(receiptOnly && admissionFiles.has(name)) &&
        now.paths.some((dir) => name === dir || name.startsWith(dir + '/'))
    )
  )
    return true;
  return (
    names.includes('bun.lock') &&
    JSON.stringify(now) !== JSON.stringify(inputs(previous(base)))
  );
}

// Compare only relevant Git tree entries for wide monorepo changes.
export function treeDiff(paths, base, source, read, receiptOnly = false) {
  const cache = new Map();
  const entry = (ref, path) => {
    for (const part of path.split('/')) {
      if (!cache.has(ref)) {
        const data = read('git/trees/' + ref);
        assert.equal(data.truncated, false);
        cache.set(ref, data.tree);
      }
      const file = cache.get(ref).find((item) => item.path === part);
      if (!file) return null;
      assert.match(file.sha, sha);
      ref = file.sha;
    }
    return ref;
  };
  // For a truncated compare, expand only the two directories containing
  // admission scripts. Every other subtree stays covered by its tree SHA.
  const releaseTree = (ref) => {
    const list = (sha) => {
      const result = read('git/trees/' + sha);
      assert.equal(result.truncated, false);
      return result.tree;
    };
    return list(ref)
      .flatMap((item) => {
        if (item.path !== 'distribution' || item.type !== 'tree') return [item];
        return list(item.sha)
          .filter(
            (child) => !admissionFiles.has(app + '/distribution/' + child.path)
          )
          .map((child) => ({ ...child, path: 'distribution/' + child.path }));
      })
      .map(({ path, mode, type, sha }) => [path, mode, type, sha]);
  };
  return paths.filter((path) => {
    const head = entry(source, path);
    assert.ok(head, 'Missing release input ' + path);
    const old = entry(base, path);
    if (head === old) return false;
    if (receiptOnly && path === app && old)
      return (
        JSON.stringify(releaseTree(head)) !== JSON.stringify(releaseTree(old))
      );
    return true;
  });
}

const git = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
const get = (path) => githubApi(['api', api + '/' + path]);

function remoteLock(ref, parse) {
  assert.match(ref, sha);
  const lock = parse(
    execFileSync(
      'gh',
      [
        'api',
        '-H',
        'Accept: application/vnd.github.raw+json',
        api + '/contents/bun.lock?ref=' + ref,
      ],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 20000 }
    )
  );
  assert.ok(lock, 'Cannot read EASY workspace inputs');
  return lock;
}

// Admission changes still invalidate a running build when main advances.
// Only the checked-out revision is local on a shallow runner.
export function inputsChanged(
  base,
  tip,
  readLock,
  read = get,
  gh = githubApi,
  receiptOnly = false
) {
  assertGitHubAncestor(base, tip, gh);
  if (base === tip) return false;
  const diff = read('compare/' + base + '...' + tip + '?per_page=1');
  assert.equal(diff.base_commit.sha, base);
  assert.ok(!('error' in diff || 'errors' in diff || 'message' in diff));
  assert.ok(Number.isSafeInteger(diff.ahead_by) && diff.ahead_by > 0);
  assert.equal(diff.behind_by, 0);
  assert.equal(diff.total_commits, diff.ahead_by);
  return affected(
    base,
    tip,
    readLock(tip),
    () => diff,
    readLock,
    (paths) => treeDiff(paths, base, tip, read, receiptOnly),
    receiptOnly
  );
}

// A file-only build may cross a main commit that leaves every input of the
// signed file alone. Any unreadable comparison throws and refuses the build.
export function requireSameSigningInputs(
  source,
  main,
  { readLock, read = get, gh = githubApi }
) {
  assert.match(source, sha);
  assert.match(main, sha);
  if (source === main) return;
  assert.equal(
    inputsChanged(source, main, readLock, read, gh),
    false,
    'EASY inputs changed on main after this commit'
  );
  assert.deepEqual(
    treeDiff(signingFiles, source, main, read),
    [],
    'EASY signing files changed on main after this commit'
  );
}

export async function lockReader(source) {
  const { parseBunLock } =
    await import('../../../scripts/ci/lockfile-workspace-delta.ts');
  return (ref) => {
    if (ref !== source) return remoteLock(ref, parseBunLock);
    const lock = parseBunLock(git(['show', source + ':bun.lock']));
    assert.ok(lock, 'Cannot read EASY workspace inputs');
    return lock;
  };
}

export function current(source, main, train) {
  assert.match(source, sha);
  assert.match(main, sha);
  if (source === main) return true;
  if (
    train?.internal === true &&
    !inputsChanged(source, main, train.readLock, train.read, train.gh)
  )
    return true;
  const time = new Date();
  const hour = (time.getUTCHours() + 7) % 24;
  const offset = hour % 4 === 0 && time.getUTCMinutes() < 7 ? 0 : 4;
  const next = String((hour - (hour % 4) + offset) % 24).padStart(2, '0');
  console.log(
    '::notice::main moved, nothing uploaded, next try ' + next + ':07 ICT'
  );
  return false;
}

export function unused(number, read) {
  assert.match(number, /^[1-9]\d{0,8}$/u);
  for (const kind of ['attempt', 'receipt']) {
    const list = read(
      'actions/artifacts?name=easy-ios-' + kind + '-' + number + '&per_page=1'
    );
    assert.ok(
      list.total_count === 0 && list.artifacts.length === 0,
      'EASY build ' +
        number +
        ' has a prior ' +
        kind +
        '. Reconcile with Apple before retrying.'
    );
  }
}

async function plan() {
  const env = process.env;
  if (checkHold(env.EASY_RELEASE_HOLD)) {
    // Leave ready and changed unset at every gate, including reservation.
    // A step's name shows the end of the hold.
    if (env.GITHUB_OUTPUT)
      appendFileSync(
        env.GITHUB_OUTPUT,
        `hold=${JSON.parse(env.EASY_RELEASE_HOLD).until}\n`
      );
    console.log('Skipping EASY delivery while the release hold is active.');
    return;
  }
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.ok(
    ['push', 'schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)
  );
  const mode = process.argv[2];
  assert.ok([undefined, '--current', '--attempt'].includes(mode));
  if (mode === '--attempt') unused(env.BUILD_NUMBER, get);
  const main = get('git/ref/heads/main');
  assert.equal(main.ref, 'refs/heads/main');
  const source = git(['rev-parse', 'HEAD']);
  assert.equal(source, env.GITHUB_SHA);
  const readLock = await lockReader(source);
  const internal =
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.EASY_OFFLINE_DEMO === 'true';
  if (!current(source, main.object.sha, { internal, readLock })) return;
  if (mode) {
    if (mode === '--attempt')
      writeFileSync(
        join(env.RUNNER_TEMP, 'easy-attempt.txt'),
        [
          env.GITHUB_SHA,
          env.BUILD_NUMBER,
          env.GITHUB_RUN_ID,
          env.GITHUB_RUN_ATTEMPT,
        ].join(' ') + '\n',
        { flag: 'wx', mode: 0o600 }
      );
    appendFileSync(env.GITHUB_OUTPUT, 'ready=true\n');
    return;
  }
  unused(env.NEXT_BUILD, get);
  const base = receipt(
    String(Number(env.NEXT_BUILD) - 1),
    env.EASY_INITIAL_RECEIPT,
    get
  );
  const changed = inputsChanged(base, source, readLock, get, githubApi, true);
  console.log('EASY inputs changed since ' + base + ': ' + changed);
  appendFileSync(env.GITHUB_OUTPUT, 'changed=' + changed + '\n');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await plan();
}

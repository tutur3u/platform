import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fullSha = /^[a-f0-9]{40}$/u;
const mainRef = 'refs/heads/main';
const productionRef = 'refs/heads/production';
const candidateRef = 'refs/heads/release-candidate';

function requireSha(value, name) {
  assert.match(value ?? '', fullSha, `Expected exact ${name} SHA`);
  return value;
}

export function commitIdentity(run, candidate) {
  requireSha(candidate, 'candidate');
  const [sha, tree, parents] = run('git', [
    'show',
    '-s',
    '--format=%H%n%T%n%P',
    candidate,
  ])
    .trim()
    .split('\n');
  assert.equal(sha, candidate, 'Candidate commit differs');
  requireSha(tree, 'tree');
  return { sha, tree, parents: (parents ?? '').split(' ') };
}

function assertParents(actual, main, release) {
  requireSha(main, 'main parent');
  requireSha(release, 'release parent');
  assert.deepEqual(
    actual.parents,
    [main, release],
    'Candidate parents differ from the plan'
  );
}

function mergeTree(run, main, release) {
  return requireSha(
    run('git', [
      'merge-tree',
      '--write-tree',
      requireSha(main, 'main parent'),
      requireSha(release, 'release parent'),
    ]).trim(),
    'clean merge tree'
  );
}

function assertCandidate(actual, { sha, tree, main, release }) {
  assert.equal(
    actual.sha,
    requireSha(sha, 'planned candidate'),
    'Candidate SHA differs from the plan'
  );
  assert.equal(
    actual.tree,
    requireSha(tree, 'planned tree'),
    'Candidate tree differs from the plan'
  );
  assertParents(actual, main, release);
}

function readOriginRefs(run, refs) {
  const values = new Map();
  for (const line of run('git', ['ls-remote', '--refs', 'origin', ...refs])
    .trim()
    .split('\n')) {
    const [sha, ref, ...rest] = line.split('\t');
    assert.ok(
      rest.length === 0 && refs.includes(ref) && !values.has(ref),
      'Unexpected remote ref listing'
    );
    values.set(ref, requireSha(sha, 'remote commit'));
  }
  assert.equal(values.size, refs.length, 'Incomplete remote ref listing');
  return values;
}

function releaseBranchRef(run, remoteBranch) {
  assert.match(
    remoteBranch ?? '',
    /^origin\/release-please--branches--[a-z0-9][-a-z0-9._/]*$/u,
    'Expected generated release ref'
  );
  const ref = `refs/heads/${remoteBranch.slice('origin/'.length)}`;
  run('git', ['check-ref-format', ref]);
  return ref;
}

export function pushValidatedMain({
  run,
  push,
  expected,
  validated,
  remoteBranch,
}) {
  assert.equal(
    validated.sha,
    expected.sha,
    'Validated candidate SHA differs from the plan'
  );
  assert.equal(
    validated.tree,
    expected.tree,
    'Validated candidate tree differs from the plan'
  );
  assert.equal(
    validated.main,
    expected.main,
    'Validated main parent differs from the plan'
  );
  assert.equal(
    validated.release,
    expected.release,
    'Validated release parent differs from the plan'
  );
  const actual = commitIdentity(run, expected.sha);
  assertCandidate(actual, expected);
  assert.equal(
    actual.tree,
    mergeTree(run, expected.main, expected.release),
    'Candidate tree differs from the clean merge'
  );
  const releaseRef = releaseBranchRef(run, remoteBranch);
  const refs = readOriginRefs(run, [mainRef, releaseRef]);
  assert.equal(
    refs.get(mainRef),
    expected.main,
    'Main advanced; prepare and validate a new candidate'
  );
  assert.equal(
    refs.get(releaseRef),
    expected.release,
    'Release branch advanced; prepare and validate a new candidate'
  );
  run('git', ['merge-base', '--is-ancestor', expected.main, actual.sha]);

  // The exact first parent is the only old value this fast-forward may replace.
  push(
    `--force-with-lease=${mainRef}:${expected.main}`,
    `${actual.sha}:${mainRef}`
  );
}

export function syncProduction({
  run,
  push,
  target,
  dryRun,
  checkedMain = target,
}) {
  requireSha(target, 'checked main');
  const refs = readOriginRefs(run, [mainRef, productionRef]);
  assert.equal(
    refs.get(mainRef),
    requireSha(dryRun ? checkedMain : target, 'checked main ref'),
    'Main changed after the release check'
  );
  const production = refs.get(productionRef);
  if (production === target) return;
  run('git', ['fetch', '--no-tags', 'origin', production]);
  run('git', ['merge-base', '--is-ancestor', production, target]);
  if (!dryRun)
    push(
      `--force-with-lease=${productionRef}:${production}`,
      `${target}:${productionRef}`
    );
}

function writeIdentity(path, { sha, tree, parents }) {
  const [main, release] = parents;
  appendFileSync(
    path,
    `sha=${sha}\ntree=${tree}\nmain=${main}\nrelease=${release}\n`
  );
}

export function loadCandidate({ run, bundle, expected, checkout = false }) {
  assert.equal(
    run('git', ['bundle', 'list-heads', bundle]).trim(),
    `${requireSha(expected.sha, 'planned candidate')} ${candidateRef}`,
    'Candidate bundle ref differs from the plan'
  );
  run('git', ['fetch', '--no-tags', bundle, candidateRef]);
  const actual = commitIdentity(run, expected.sha);
  assertCandidate(actual, expected);
  assert.equal(
    actual.tree,
    mergeTree(run, expected.main, expected.release),
    'Candidate tree differs from the clean merge'
  );
  if (checkout) run('git', ['checkout', '--detach', actual.sha]);
  return actual;
}

async function main(mode, env) {
  const { PUSH_TOKEN: _, ...readEnv } = env;
  const run = (command, args) =>
    execFileSync(command, args, {
      encoding: 'utf8',
      env: { ...readEnv, GIT_NO_REPLACE_OBJECTS: '1' },
      timeout: 120_000,
    });
  const push = (...args) => {
    const script = fileURLToPath(
      new URL('./github-token-push.sh', import.meta.url)
    );
    const result = spawnSync('bash', [script, ...args], {
      env,
      stdio: 'inherit',
      timeout: 120_000,
    });
    if (result.error || result.status !== 0)
      throw new Error('Protected git push failed');
  };
  const expected = {
    sha: env.CANDIDATE_SHA,
    tree: env.CANDIDATE_TREE,
    main: env.MAIN_SHA,
    release: env.RELEASE_SHA,
  };
  const bundle = join(env.RUNNER_TEMP, 'release-candidate.bundle');

  if (mode === 'prepare') {
    assert.equal(
      env.GITHUB_ACTIONS,
      'true',
      'Candidate preparation is CI-only'
    );
    assert.equal(
      run('git', ['rev-parse', 'HEAD']).trim(),
      requireSha(expected.main, 'planned main')
    );
    run('git', [
      'fetch',
      '--no-tags',
      'origin',
      requireSha(expected.release, 'planned release'),
    ]);
    const tree = mergeTree(run, expected.main, expected.release);
    const sha = run('git', [
      'commit-tree',
      tree,
      '-p',
      expected.main,
      '-p',
      expected.release,
      '-m',
      'Merge generated release branch',
    ]).trim();
    const actual = commitIdentity(run, sha);
    assertParents(actual, expected.main, expected.release);
    run('git', [
      'branch',
      candidateRef.slice('refs/heads/'.length),
      actual.sha,
    ]);
    run('git', [
      'bundle',
      'create',
      bundle,
      candidateRef,
      `^${expected.main}`,
      `^${expected.release}`,
    ]);
    writeIdentity(env.GITHUB_OUTPUT, actual);
  } else if (mode === 'validate-checkout' || mode === 'load') {
    assert.equal(
      run('git', ['rev-parse', 'HEAD']).trim(),
      requireSha(expected.main, 'planned main')
    );
    requireSha(expected.release, 'planned release');
    if (mode === 'load') {
      const releaseRef = releaseBranchRef(run, env.MERGED_BRANCH);
      run('git', [
        'fetch',
        '--no-tags',
        'origin',
        `${releaseRef}:refs/remotes/${env.MERGED_BRANCH}`,
      ]);
      assert.equal(
        run('git', ['rev-parse', env.MERGED_BRANCH]).trim(),
        expected.release,
        'Release branch advanced; prepare a new candidate'
      );
    } else {
      run('git', ['fetch', '--no-tags', 'origin', expected.release]);
    }
    const actual = loadCandidate({
      run,
      bundle,
      expected,
      checkout: mode === 'validate-checkout',
    });
    if (mode === 'validate-checkout') writeIdentity(env.GITHUB_OUTPUT, actual);
  } else if (mode === 'push-main') {
    pushValidatedMain({
      run,
      push,
      expected,
      validated: {
        sha: env.VALIDATED_SHA,
        tree: env.VALIDATED_TREE,
        main: env.VALIDATED_MAIN,
        release: env.VALIDATED_RELEASE,
      },
      remoteBranch: env.MERGED_BRANCH,
    });
  } else if (mode === 'sync' || mode === 'sync-check') {
    const dryRun = mode === 'sync-check';
    syncProduction({
      run,
      push,
      target: (dryRun && env.CANDIDATE_SHA) || env.EXPECTED_MAIN_SHA,
      dryRun,
      checkedMain: env.EXPECTED_MAIN_SHA,
    });
  } else {
    throw new Error('Unknown release candidate operation');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv[2], process.env);

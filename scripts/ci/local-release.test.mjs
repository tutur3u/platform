import { runIdentity } from './web-vinext-seal.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertBuildHost,
  prepareBuildCheckout,
  qualifySource,
  readReleaseArgs,
  readRollbackArgs,
  requireReleaseStep,
  sealDigest,
  selectReleaseSource,
  webProof,
  webSeal,
} from './local-release.mjs';

const source = 'a'.repeat(40);
const other = 'b'.repeat(40);
const gib = 1024n ** 3n;

test('local release requires an approved build host and disk budget', () => {
  assert.doesNotThrow(() => assertBuildHost('Macbook1.local', 50n * gib));
  assert.throws(() => assertBuildHost('M4', 100n * gib), /outside the trusted/);
  assert.throws(() => assertBuildHost('skr-studio', 49n * gib), /50 GiB/);
});

test('the override records caller dirt but never admits unpinned source bytes', () => {
  const clean = {
    head: source,
    pin: { source, mainHead: source },
    dirty: false,
  };
  assert.equal(selectReleaseSource(clean), source);
  assert.equal(
    selectReleaseSource({
      head: other,
      pin: { source, mainHead: other },
      dirty: false,
      sha: source,
    }),
    source
  );
  assert.throws(
    () => selectReleaseSource({ ...clean, dirty: true }),
    /clean checkout/
  );
  assert.throws(
    () => selectReleaseSource({ ...clean, head: other, sha: source }),
    /clean checkout/
  );
  assert.equal(
    selectReleaseSource({
      ...clean,
      head: other,
      dirty: true,
      sha: source,
      override: 'Unrelated local notes',
    }),
    source
  );
  assert.throws(
    () => selectReleaseSource({ ...clean, sha: other, override: 'Emergency' }),
    /admitted main commit/
  );
});

test('app and rollback arguments are limited to reviewed workflow inputs', () => {
  assert.equal(
    readReleaseArgs(['web/api-core', '--sha', source]).target.family,
    'api-core'
  );
  assert.equal(
    readReleaseArgs(['forms']).target.workflow,
    'satellite-workers-production.yaml'
  );
  assert.equal(
    readReleaseArgs(['teach']).target.workflow,
    'serving-workers-production.yaml'
  );
  assert.equal(
    readReleaseArgs(['cron-control']).target.workflow,
    'cron-control-cloudflare.yaml'
  );
  const calendar = readReleaseArgs(['calendar']).target;
  assert.equal(calendar.workflow, 'wave1-native-production.yaml');
  assert.deepEqual(calendar.inputs, { app: 'calendar' });
  for (const args of [
    ['web/../gateway'],
    ['meet', '--sha', 'main'],
    ['meet', '--override', 'multi\nline'],
    ['meet', '--sha', source, '--sha', other],
  ])
    assert.throws(() => readReleaseArgs(args));
  assert.equal(
    readRollbackArgs(['web/api-core', '--run', '1234']).runId,
    '1234'
  );
  assert.throws(() =>
    readRollbackArgs(['web/api-core', '--run', 'file:receipt'])
  );
  assert.throws(() => readRollbackArgs(['teach', '--run', '1234']));
});

const web = readReleaseArgs(['web/api-core']).target;
const repo = 'tutur3u/platform';
const ahead = {
  status: 'ahead',
  ahead_by: 1,
  behind_by: 0,
  total_commits: 1,
  base_commit: { sha: source },
  merge_base_commit: { sha: source },
  commits: [],
};

test('main can advance before qualification and between build, seal and publish', () => {
  const previous = { source, mainHead: source };
  const gh = ([, path]) => {
    if (path.endsWith('/git/ref/heads/main'))
      return { ref: 'refs/heads/main', object: { type: 'commit', sha: other } };
    assert.equal(
      path,
      `repos/${repo}/compare/${source}...${other}?per_page=1&page=2`
    );
    return ahead;
  };
  const expected = { source, mainHead: other };
  const admit = (params) => {
    assert.deepEqual(params, { app: web.name, source, dispatch: other, gh });
    return expected;
  };
  assert.equal(qualifySource(web, source, undefined, gh, admit), expected);
  assert.equal(qualifySource(web, source, previous, gh, admit), expected);
  assert.throws(
    () =>
      qualifySource(web, source, previous, gh, () => {
        throw new Error('incompatible migrations');
      }),
    /incompatible migrations/
  );
  assert.throws(
    () =>
      qualifySource(web, source, previous, gh, () => ({
        source: other,
        mainHead: other,
      })),
    /Changed release source/
  );
  assert.throws(
    () =>
      qualifySource(
        web,
        source,
        previous,
        (args) =>
          args[1].includes('/compare/')
            ? { ...ahead, status: 'diverged' }
            : gh(args),
        () => expected
      ),
    /rewritten/
  );
  for (const app of ['track', 'forms', 'calendar', 'cron-control']) {
    assert.throws(
      () =>
        qualifySource(
          readReleaseArgs([app]).target,
          source,
          previous,
          gh,
          admit
        ),
      /requires the main dispatch SHA/
    );
  }
});

const dispatch = {
  id: 123,
  head_branch: 'main',
  head_sha: other,
  repository: { full_name: repo },
  head_repository: { full_name: repo },
  event: 'workflow_dispatch',
  run_attempt: 1,
  status: 'completed',
  conclusion: 'success',
};
const hash = '1'.repeat(64);
const seal = { runId: '123', workflowSha: other };
const family = web.family;

test('the exact seal and receipt must be present on the trusted build run', () => {
  const run = {
    ...dispatch,
    path: '.github/workflows/web-vinext-families-build.yaml',
    display_title: `Web vinext families ${source}`,
  };
  const artifacts = [family, 'receipt'].map((name, index) => ({
    name: `web-vinext-sealed-${name}`,
    id: index + 1,
    expired: false,
    size_in_bytes: 42,
    digest: `sha256:${hash}`,
  }));
  const read =
    (built = run, items = artifacts) =>
    ([, path]) => {
      if (path.includes('/compare/')) return ahead;
      if (path.includes('/artifacts?'))
        return { total_count: items.length, artifacts: items };
      return built;
    };
  const proof = webSeal('123', source, family, read());
  assert.deepEqual(proof, {
    ...seal,
    artifact: { id: 1, digest: hash },
    receipt: { id: 2, digest: hash },
  });
  for (const change of [
    { head_branch: 'fork' },
    { run_attempt: 2 },
    { display_title: `Web vinext families ${other}` },
  ]) {
    assert.throws(() =>
      webSeal('123', source, family, read({ ...run, ...change }))
    );
  }
  for (const change of [
    { expired: true },
    { digest: 'missing' },
    { name: 'web-vinext-sealed-public-auth' },
  ]) {
    assert.throws(() =>
      webSeal(
        '123',
        source,
        family,
        read(run, [{ ...artifacts[0], ...change }, artifacts[1]])
      )
    );
  }
});

test('a successful workflow cannot substitute a skipped or foreign publication step', () => {
  const run = { ...dispatch, path: `.github/workflows/${web.workflow}` };
  const request = { id: '123', workflow: web.workflow };
  const job = {
    run_id: 123,
    head_sha: other,
    conclusion: 'success',
    steps: [{ name: web.verifyStep, conclusion: 'success' }],
  };
  const read =
    (changes) =>
    ([, path]) => {
      if (path.includes('/compare/')) return ahead;
      if (path.includes('/jobs?'))
        return { total_count: 1, jobs: [{ ...job, ...changes }] };
      return run;
    };
  assert.equal(requireReleaseStep(request, web, source, read()), run);
  for (const change of [
    { steps: [...job.steps, ...job.steps] },
    { run_id: 124 },
    { head_sha: source },
    { steps: [{ name: web.verifyStep, conclusion: 'skipped' }] },
  ]) {
    assert.throws(
      () => requireReleaseStep(request, web, source, read(change)),
      /without verified publication/
    );
  }
});

test('the hosted build and live receipt must agree on product, tooling and family seal', () => {
  const manifest = {
    schema: 'tuturuuu.web-vinext-seal-receipt/v1',
    sha: source,
    run: runIdentity({
      GITHUB_REPOSITORY: repo,
      GITHUB_RUN_ID: '123',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/web-vinext-families-build.yaml@refs/heads/main`,
      SHA: source,
      GITHUB_SHA: other,
      VINEXT_TOOLING_SHA256: hash,
    }),
    families: { [family]: { sealSha256: hash } },
  };
  const digest = sealDigest(seal, source, family, manifest);
  for (const change of [
    { sourceSha: other },
    { workflowSha: source },
    { toolingSha256: '' },
    { runId: '124' },
  ]) {
    assert.throws(() =>
      sealDigest(seal, source, family, {
        ...manifest,
        run: { ...manifest.run, ...change },
      })
    );
  }
  const verifiedAt = '2026-12-29T06:00:00Z';
  const evidence = {
    preimage: {
      version: 'abcdabcd-1234-5678-9012-111111111111',
      deployment: 'abcdabcd-1234-5678-9012-222222222222',
    },
    promoteDeployment: 'abcdabcd-1234-5678-9012-333333333333',
    candidateVersion: 'abcdabcd-1234-5678-9012-444444444444',
    status: 'live',
    verifiedAt,
    sealSha256: hash,
  };
  const receipt = {
    verifiedAt,
    runIdentity: '124',
    sealRunId: '123',
    sha: source,
    families: { [family]: evidence },
  };
  const check = (change) =>
    webProof({ ...dispatch, id: 124 }, family, source, seal, digest, {
      ...receipt,
      ...change,
    });
  assert.deepEqual(check(), {
    sealSha256: hash,
    status: 'live',
    deployment: evidence.promoteDeployment,
  });
  assert.deepEqual(
    check({ families: { [family]: { ...evidence, status: 'no-op' } } }),
    {
      sealSha256: hash,
      status: 'no-op',
      deployment: evidence.preimage.deployment,
    }
  );
  for (const change of [
    { sha: other },
    { runIdentity: '123' },
    { sealRunId: '124' },
    { failed: true },
  ])
    assert.throws(() => check(change));
  for (const change of [
    { sealSha256: '2'.repeat(64) },
    { status: 'rolled-back' },
    { candidateVersion: evidence.preimage.version },
    { promoteDeployment: null },
    { preimage: null },
    { verifiedAt: null },
  ])
    assert.throws(() =>
      check({ families: { [family]: { ...evidence, ...change } } })
    );
});

test('checkout uses the pinned source and trusted driver even when main advances before fetch', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pinned-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const upstream = join(root, 'upstream');
  const checkout = join(root, 'checkout');
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  git('init', '--quiet', '-b', 'main', upstream);
  const upstreamGit = (...args) => git('-C', upstream, ...args);
  upstreamGit('config', 'user.name', 'fixture');
  upstreamGit('config', 'user.email', 'fixture@example.invalid');
  mkdirSync(join(upstream, 'scripts/ci'), { recursive: true });
  mkdirSync(join(upstream, 'packages/utils/src'), { recursive: true });
  function snapshot(value) {
    writeFileSync(join(upstream, 'packages/utils/src/shared.mjs'), value);
    writeFileSync(join(upstream, 'product'), value);
    writeFileSync(join(upstream, 'scripts/ci/local-release-build.mjs'), value);
    upstreamGit('add', '.');
    upstreamGit('commit', '-qm', value);
    return upstreamGit('rev-parse', 'HEAD');
  }
  const pin = {
    source: snapshot('product revision'),
    mainHead: snapshot('admitted tooling'),
  };
  snapshot('later main');
  const driver = prepareBuildCheckout(pin, checkout, (...args) => {
    if (args.includes('fetch')) {
      const remote = args.indexOf('https://github.com/tutur3u/platform.git');
      assert.ok(remote >= 0);
      args[remote] = upstream;
    }
    return git(...args);
  });
  assert.equal(
    readFileSync(join(checkout, 'product'), 'utf8'),
    'product revision'
  );
  assert.equal(readFileSync(driver, 'utf8'), 'admitted tooling');
  assert.equal(
    readFileSync(join(root, 'tools/packages/utils/src/shared.mjs'), 'utf8'),
    'admitted tooling'
  );
  assert.equal(git('-C', checkout, 'status', '--porcelain'), '');
});

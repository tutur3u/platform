import assert from 'node:assert/strict';
import test from 'node:test';
import { assertAlone } from '../../../desktop-dev/approval.mjs';
import {
  checkApproval,
  hash,
  pin,
  qualify,
  requireEngineProof,
  requireEngineSource,
  requireUnsigned,
  source,
  version,
} from './approval.mjs';

const now = Date.parse('2026-12-30T11:00:00Z');
const commit = 'a'.repeat(40);
function fixture(mode = 'sign', changes = {}) {
  const text = JSON.stringify({
    schema: 1,
    number: 17,
    commit,
    source,
    ...pin,
    mode,
    target: 'darwin-x64',
    version,
    publish: false,
    from: '2026-12-30T10:00:00Z',
    until: '2026-12-30T12:00:00Z',
    ...(mode === 'sign' ? { unsignedRun: 123, logReviewed: true } : {}),
    ...changes,
  });
  return {
    GITHUB_RUN_NUMBER: '17',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: 'b'.repeat(40),
    EXPECTED_SHA: commit,
    INTEL_MODE: mode,
    INTEL_APPROVAL: text,
    APPROVAL_SHA256: hash(text),
  };
}

test('the reviewed dispatch can recheck its approval before signing', () => {
  checkApproval(fixture(), 'approve', now);
  checkApproval(fixture(), 'sign', now);
  checkApproval(fixture('unsigned'), 'approve', now);
});

for (const [name, context, stage] of [
  [
    'expired after signing',
    fixture('sign', { until: '2026-12-30T11:00:00Z' }),
    'seal',
  ],
  ['unsigned at seal', fixture('unsigned'), 'seal'],
  ['unreviewed log', fixture('sign', { logReviewed: false }), 'sign'],
  ['wrong number', fixture('sign', { number: 18 }), 'approve'],
  [
    'spent number on another dispatch',
    { ...fixture(), GITHUB_RUN_NUMBER: '18' },
    'approve',
  ],
  ['repeat attempt', { ...fixture(), GITHUB_RUN_ATTEMPT: '2' }, 'sign'],
  ['expired', fixture('sign', { until: '2026-12-30T11:00:00Z' }), 'sign'],
  ['wrong mode', { ...fixture(), INTEL_MODE: 'unsigned' }, 'approve'],
  ['unknown mode', fixture('publish'), 'approve'],
  ['unsigned approval at signer', fixture('unsigned'), 'sign'],
  [
    'changed approval',
    { ...fixture(), APPROVAL_SHA256: '0'.repeat(64) },
    'sign',
  ],
  ['earlier version', fixture('sign', { version: '1.1.0' }), 'approve'],
  [
    'other engine source',
    fixture('sign', { engineSource: 'c'.repeat(40) }),
    'approve',
  ],
  ['changed pin', fixture('sign', { engineHash: 'b'.repeat(64) }), 'approve'],
]) {
  test('refuse ' + name, () => {
    assert.throws(
      () => checkApproval(context, stage, now),
      assert.AssertionError
    );
  });
}

test('only the exact Intel signer may omit itself from the active list', async () => {
  const active = (name) => async (path) => {
    if (path.includes('/jobs')) {
      return {
        total_count: 1,
        jobs: [{ name: 'Sign and notarize Intel Beta', status: 'in_progress' }],
      };
    }
    const runs = path.includes('/' + name + '/runs?status=in_progress&')
      ? [{ id: 81, event: 'workflow_dispatch' }]
      : [];
    return { total_count: runs.length, workflow_runs: runs };
  };
  const intel = active('desktop-intel-beta.yaml');
  await assertAlone(intel, 81);
  await assert.rejects(assertAlone(intel), /Another app/u);
  await assert.rejects(assertAlone(intel, 82), /Another app/u);
  await assert.rejects(
    assertAlone(active('desktop-stable-one-off.yaml'), 81),
    /Another app/u
  );
});

const file = '.github/workflows/desktop-intel-beta.yaml';
const blob = 'c'.repeat(40);
const rev = (command, ref) => {
  assert.equal(command, 'rev-parse');
  assert(['HEAD', 'HEAD:' + file].includes(ref));
  return ref === 'HEAD' ? commit : blob;
};
const tip = async (path) => {
  assert.equal(path, 'contents/' + file + '?ref=' + 'b'.repeat(40));
  return { type: 'file', sha: blob };
};

test('approve an earlier main commit while the dispatch and live heads move', async () => {
  const context = fixture();
  checkApproval(context, 'approve', now);
  checkApproval(context, 'sign', now);
  const result = await qualify(context, tip, rev, (request) => {
    assert.deepEqual(request, {
      app: 'desktop',
      source: commit,
      dispatch: 'b'.repeat(40),
    });
    return { mainHead: 'd'.repeat(40) };
  });
  assert.equal(result.mainHead, 'd'.repeat(40));
  assert.throws(() =>
    checkApproval({ ...context, EXPECTED_SHA: context.GITHUB_SHA }, 'sign', now)
  );
});

test('reject a different workflow object before qualification', async () => {
  const changed = async () => ({ type: 'file', sha: 'e'.repeat(40) });
  await assert.rejects(
    qualify(fixture(), changed, rev, () => assert.fail()),
    /Workflow changed/u
  );
});

test('reject a source reachable only through a second parent', async () => {
  const { requirePinnedSource } =
    await import('../../../desktop-stable/pinned-source.mjs');
  const context = fixture();
  const dispatch = context.GITHUB_SHA;
  const gh = ([, path]) => {
    if (path.endsWith('/git/ref/heads/main'))
      return {
        ref: 'refs/heads/main',
        object: { type: 'commit', sha: dispatch },
      };
    assert(path.endsWith('/commits?sha=' + dispatch + '&per_page=100'));
    return [
      { sha: dispatch, parents: [{ sha: 'd'.repeat(40) }, { sha: commit }] },
      { sha: 'd'.repeat(40), parents: [] },
      { sha: commit, parents: [] },
    ];
  };
  await assert.rejects(
    qualify(context, tip, rev, (args) => requirePinnedSource({ ...args, gh })),
    { code: 'PIN_HISTORY' }
  );
});

test('the engine comes from its own commit of main with the proven files', async () => {
  const answers = (changes = {}) => {
    const { sha, base, behind } = {
      sha: pin.engineTree,
      base: pin.engineSource,
      behind: 0,
      ...changes,
    };
    return async (path) => {
      if (path === 'git/trees/' + pin.engineSource + ':apps/lumen/app')
        return { sha };
      const range = pin.engineSource + '...' + commit;
      assert.equal(path, 'compare/' + range + '?per_page=1');
      return { merge_base_commit: { sha: base }, behind_by: behind };
    };
  };
  await requireEngineSource(fixture(), answers());
  for (const changes of [
    { sha: 'e'.repeat(40) },
    { base: 'e'.repeat(40) },
    { behind: 1 },
  ])
    await assert.rejects(
      requireEngineSource(fixture(), answers(changes)),
      assert.AssertionError
    );
});

test('only a full diagnostic proves the engine', async () => {
  const proof = 'Compare two service builds and verify unsigned app refusal';
  const focused = 'Run the checks of an Intel release and pack nothing';
  const step = (name, conclusion = 'success') => ({ name, conclusion });
  const answers = ({ run, job, steps = [step(proof)] } = {}) => {
    const path = 'actions/runs/' + pin.diagnosticRun;
    const replies = {
      [path]: {
        head_sha: pin.engineCommit,
        path: '.github/workflows/desktop-intel-diagnostic.yaml',
        run_attempt: 1,
        conclusion: 'success',
        event: 'pull_request',
        ...run,
      },
      [path + '/jobs']: {
        total_count: 1,
        jobs: [{ conclusion: 'success', steps, ...job }],
      },
    };
    return async (asked) => {
      assert(Object.hasOwn(replies, asked));
      return replies[asked];
    };
  };
  await requireEngineProof(answers());
  for (const changes of [
    { steps: [step(focused)] },
    { steps: [] },
    { steps: [step(proof, 'skipped')] },
    { job: { conclusion: 'failure' } },
    { run: { head_sha: 'e'.repeat(40) } },
    { run: { path: '.github/workflows/desktop-intel-beta.yaml' } },
    { run: { run_attempt: 2 } },
    { run: { conclusion: 'failure' } },
    { run: { event: 'workflow_dispatch' } },
  ])
    await assert.rejects(
      requireEngineProof(answers(changes)),
      assert.AssertionError
    );
});

test('the reviewed unsigned build must have passed on the exact source', async () => {
  const run = {
    id: 123,
    path: '.github/workflows/desktop-intel-beta.yaml',
    head_branch: 'main',
    event: 'workflow_dispatch',
    run_attempt: 1,
    conclusion: 'success',
    display_title: 'Intel Beta unsigned ' + commit,
  };
  const jobs = [
    'admit',
    'approve',
    'build',
    'Sign and notarize Intel Beta',
    'verify',
  ].map((name, i) => ({ name, conclusion: i < 3 ? 'success' : 'skipped' }));
  const get = async (path) =>
    path.endsWith('/jobs') ? { total_count: 5, jobs } : run;
  await requireUnsigned(fixture(), get);
  jobs[2].conclusion = 'skipped';
  await assert.rejects(requireUnsigned(fixture(), get));
  jobs[2].conclusion = 'success';
  run.display_title = 'Intel Beta unsigned ' + 'c'.repeat(40);
  await assert.rejects(requireUnsigned(fixture(), get));
});

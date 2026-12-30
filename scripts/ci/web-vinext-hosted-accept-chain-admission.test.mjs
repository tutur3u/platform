import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  acceptLeftoversInput,
  formatAcceptLeftovers,
  leftoverSealRunIds,
  parseAcceptLeftovers,
  parseLeftoverSealRunIds,
} from './web-vinext-hosted-accept.mjs';
import {
  LEFTOVER_SEAL_REFUSED,
  loadLeftoverSeals,
  prepareLeftoverSeals,
} from './web-vinext-hosted-accept-chain.mjs';
import {
  preparePublish,
  resolveTriggerAdmission,
} from './web-vinext-hosted-publish.mjs';
import { verifySealedFamily } from './web-vinext-sealed-artifact.mjs';
import { fixtureApp, SHA } from './web-vinext-seal.fixture.mjs';
import { sealFamily } from './web-vinext-seal.mjs';
import { NEXT } from './web-vinext-hosted-provider.fixture.mjs';
import { NAMED, OTHER } from './web-vinext-hosted-accept.fixture.mjs';

const CHAIN = `${NAMED}+${OTHER}`;
const SEAL_RUN = '48039001776';
const LEFTOVER_RUN = '47912778022';
const LETTERED = 'abcdef00-0000-4000-8000-00000000000a';
const THIRD = '00000000-0000-4000-8000-0000000000c3';
const FOURTH = '00000000-0000-4000-8000-0000000000c4';
const FIFTH = '00000000-0000-4000-8000-0000000000c5';
const CHAIN3 = `${CHAIN}+${THIRD}`;
const CHAIN4 = `${CHAIN3}+${FOURTH}`;
const HEAD = 'f'.repeat(40);
const REFUSED_SEAL = new RegExp(LEFTOVER_SEAL_REFUSED, 'u');
const dispatch = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  VINEXT_PRODUCTION_SHA: NEXT,
  VINEXT_SEAL_RUN_ID: SEAL_RUN,
  VINEXT_ACCEPT_LEFTOVERS: `dashboard=${CHAIN}`,
  VINEXT_LEFTOVER_SEAL_RUN_IDS: LEFTOVER_RUN,
};

test('accept_leftovers parses bottom-to-top chains of at most four versions', () => {
  const families = ['api-ops', 'dashboard'];
  const parsed = parseAcceptLeftovers(
    ` api-ops=${NAMED}, dashboard=${CHAIN}`,
    families
  );
  assert.deepEqual(parsed, { 'api-ops': NAMED, dashboard: CHAIN });
  assert.equal(
    formatAcceptLeftovers(parsed),
    `api-ops=${NAMED},dashboard=${CHAIN}`
  );
  assert.deepEqual(parseAcceptLeftovers(`dashboard=${CHAIN3}`, families), {
    dashboard: CHAIN3,
  });
  assert.deepEqual(parseAcceptLeftovers(`dashboard=${CHAIN4}`, families), {
    dashboard: CHAIN4,
  });
  for (const invalid of [
    `dashboard=${CHAIN4}+${FIFTH}`,
    `dashboard=${CHAIN}+${NAMED}`,
    `dashboard=${NAMED}+${NAMED}`,
    `dashboard=${NAMED}+`,
    `dashboard=+${NAMED}`,
    `dashboard=${NAMED}++${OTHER}`,
    `dashboard=${NAMED}+${LETTERED.toUpperCase()}`,
    `dashboard=${NAMED} + ${OTHER}`,
  ]) {
    assert.throws(() => parseAcceptLeftovers(invalid, families), invalid);
  }
});

test('leftover_seal_run_ids parses at most three distinct numeric run ids', () => {
  assert.deepEqual(parseLeftoverSealRunIds(''), []);
  assert.deepEqual(parseLeftoverSealRunIds(` ${LEFTOVER_RUN} `), [
    LEFTOVER_RUN,
  ]);
  assert.deepEqual(parseLeftoverSealRunIds(`${LEFTOVER_RUN},${SEAL_RUN}1`), [
    LEFTOVER_RUN,
    `${SEAL_RUN}1`,
  ]);
  assert.deepEqual(parseLeftoverSealRunIds('1,2,3'), ['1', '2', '3']);
  for (const invalid of [
    `${LEFTOVER_RUN},${LEFTOVER_RUN}`,
    `1,2,${LEFTOVER_RUN},${LEFTOVER_RUN}`,
    '1,2,3,4',
    '0',
    `${LEFTOVER_RUN},`,
    'abc',
    `${LEFTOVER_RUN}\n1`,
  ]) {
    assert.throws(() => parseLeftoverSealRunIds(invalid), invalid);
  }
});

test('chain admission carries over every accept_leftovers refusal', () => {
  assert.deepEqual(acceptLeftoversInput(dispatch, ['dashboard']), {
    dashboard: CHAIN,
  });
  assert.deepEqual(leftoverSealRunIds(dispatch, ['dashboard']), [LEFTOVER_RUN]);
  const run = { ...dispatch, GITHUB_EVENT_NAME: 'workflow_run' };
  assert.deepEqual(acceptLeftoversInput(run, ['dashboard']), {});
  assert.deepEqual(leftoverSealRunIds(run, ['dashboard']), []);
  for (const edit of [
    { VINEXT_ROLLBACK_RUN_ID: '47918196116' },
    { VINEXT_INDEPENDENT_RELEASE: 'true' },
    { VINEXT_PRODUCTION_SHA: '' },
    { VINEXT_SEAL_RUN_ID: '' },
    { VINEXT_ACCEPT_LEFTOVERS: '' },
    { VINEXT_LEFTOVER_SEAL_RUN_IDS: '' },
    { VINEXT_LEFTOVER_SEAL_RUN_IDS: 'x' },
  ]) {
    assert.throws(() =>
      leftoverSealRunIds({ ...dispatch, ...edit }, ['dashboard'])
    );
    assert.throws(() =>
      acceptLeftoversInput({ ...dispatch, ...edit }, ['dashboard'])
    );
  }
  assert.throws(() => acceptLeftoversInput(dispatch, ['api-ops']));
  // A chain of three still needs its seals, and accepts three of them.
  const three = { ...dispatch, VINEXT_ACCEPT_LEFTOVERS: `dashboard=${CHAIN3}` };
  assert.throws(
    () =>
      acceptLeftoversInput({ ...three, VINEXT_LEFTOVER_SEAL_RUN_IDS: '' }, [
        'dashboard',
      ]),
    /A leftover chain requires leftover_seal_run_ids/u
  );
  const listed = `${LEFTOVER_RUN},47912778099,${SEAL_RUN}`;
  assert.deepEqual(
    leftoverSealRunIds({ ...three, VINEXT_LEFTOVER_SEAL_RUN_IDS: listed }, [
      'dashboard',
    ]),
    [LEFTOVER_RUN, '47912778099', SEAL_RUN]
  );
  // A single named version keeps working without leftover seals.
  assert.deepEqual(
    acceptLeftoversInput(
      {
        ...dispatch,
        VINEXT_ACCEPT_LEFTOVERS: `dashboard=${NAMED}`,
        VINEXT_LEFTOVER_SEAL_RUN_IDS: '',
      },
      ['dashboard']
    ),
    { dashboard: NAMED }
  );
});

test('admission outputs the canonical leftover seal run ids and refuses a rollback before GitHub', () => {
  const gh = ([, path]) => {
    if (path.endsWith('/git/ref/heads/production'))
      return {
        ref: 'refs/heads/production',
        object: { type: 'commit', sha: NEXT },
      };
    if (path.endsWith('deployment-branch-policies'))
      return { branch_policies: [{ name: 'main', type: 'branch' }] };
    return {
      name: 'web-vinext-production-publish',
      deployment_branch_policy: {
        custom_branch_policies: true,
        protected_branches: false,
      },
    };
  };
  const env = {
    ...dispatch,
    GITHUB_REF: 'refs/heads/main',
    VINEXT_FAMILIES: 'api-core,dashboard',
    VINEXT_LEFTOVER_SEAL_RUN_IDS: ` ${LEFTOVER_RUN} `,
  };
  const resolved = resolveTriggerAdmission(env, gh);
  assert.equal(resolved.acceptLeftovers, `dashboard=${CHAIN}`);
  assert.equal(resolved.leftoverSealRunIds, LEFTOVER_RUN);
  assert.throws(
    () =>
      resolveTriggerAdmission(
        { ...env, VINEXT_ROLLBACK_RUN_ID: '47918196116' },
        () => assert.fail('a rollback with leftover seals reached GitHub')
      ),
    /accept_leftovers requires/u
  );
});

function sealGh({
  title = `Web vinext families ${SHA}`,
  status = 'ahead',
} = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args[1]);
    if (args[1].endsWith(`/actions/runs/${LEFTOVER_RUN}`))
      return { id: Number(LEFTOVER_RUN), display_title: title };
    if (args[1].includes('/compare/')) return { status };
    return assert.fail(`Unexpected read ${args[1]}`);
  };
  return { gh, calls };
}

const verified = (edit = {}) => ({
  receipt: { families: { dashboard: { sealSha256: 'd'.repeat(64) } } },
  run: {
    id: Number(LEFTOVER_RUN),
    created_at: '2026-12-07T20:33:33Z',
    ...edit,
  },
});

test('prepare verifies each leftover seal through attestation and requires an ancestor sha', () => {
  const { gh, calls } = sealGh();
  const seen = [];
  const prepared = prepareLeftoverSeals([LEFTOVER_RUN], {
    sha: HEAD,
    directory: '/work',
    gh,
    verify: (options) => {
      seen.push(options);
      return verified();
    },
  });
  assert.deepEqual(prepared, {
    leftoverSeals: [
      {
        runId: LEFTOVER_RUN,
        sha: SHA,
        createdAt: '2026-12-07T20:33:33Z',
        families: { dashboard: 'd'.repeat(64) },
      },
    ],
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].runId, LEFTOVER_RUN);
  assert.equal(seen[0].sha, SHA);
  assert.equal(seen[0].requireExactRunHead, true);
  assert.equal(seen[0].historical, true);
  assert.equal(seen[0].outDir, join('/work', 'leftover-seals', LEFTOVER_RUN));
  assert.ok(calls.includes(`repos/tutur3u/platform/compare/${SHA}...${HEAD}`));
  assert.deepEqual(prepareLeftoverSeals([], { gh: assert.fail }), {});
});

test('prepare stops on an expired, non-attesting, divergent or unreadable leftover seal', () => {
  const options = (gh, verify = () => verified()) => ({
    sha: HEAD,
    directory: '/work',
    gh,
    verify,
  });
  const expired = () => {
    throw new Error('seal artifact expired');
  };
  assert.throws(
    () => prepareLeftoverSeals([LEFTOVER_RUN], options(sealGh().gh, expired)),
    /expired/u
  );
  for (const [gh, verify] of [
    [sealGh({ status: 'behind' }).gh],
    [sealGh({ status: 'diverged' }).gh],
    [sealGh({ title: 'Web vinext families main' }).gh],
    [sealGh().gh, () => verified({ created_at: null })],
    [sealGh().gh, () => verified({ created_at: 'yesterday' })],
    [sealGh().gh, () => verified({ id: 1 })],
  ]) {
    assert.throws(
      () => prepareLeftoverSeals([LEFTOVER_RUN], options(gh, verify)),
      REFUSED_SEAL
    );
  }
});

test('prepare verifies the dispatch seal only when it is listed, like any other seal', () => {
  const MIDDLE_RUN = '47912778099';
  const shas = { [LEFTOVER_RUN]: SHA, [MIDDLE_RUN]: 'b'.repeat(40) };
  shas[SEAL_RUN] = HEAD;
  const calls = [];
  const gh = ([, path]) => {
    calls.push(path);
    const runId = /\/actions\/runs\/(\d+)$/u.exec(path)?.[1];
    if (runId) return { display_title: `Web vinext families ${shas[runId]}` };
    const compare = /\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/u.exec(
      path
    );
    if (compare)
      return { status: compare[1] === compare[2] ? 'identical' : 'ahead' };
    return assert.fail(`Unexpected read ${path}`);
  };
  const seen = [];
  const verify = (options) => {
    seen.push(options);
    return {
      receipt: { families: { dashboard: { sealSha256: options.runId } } },
      run: { id: Number(options.runId), created_at: '2026-12-08T03:30:00Z' },
    };
  };
  const runIds = [LEFTOVER_RUN, MIDDLE_RUN, SEAL_RUN];
  const options = { sha: HEAD, directory: '/work', gh, verify };
  const { leftoverSeals } = prepareLeftoverSeals(runIds, options);
  assert.deepEqual(
    leftoverSeals.map((seal) => [seal.runId, seal.sha]),
    runIds.map((runId) => [runId, shas[runId]])
  );
  assert.deepEqual(
    seen.map((entry) => [entry.runId, entry.sha, entry.outDir]),
    runIds.map((runId) => [
      runId,
      shas[runId],
      join('/work', 'leftover-seals', runId),
    ])
  );
  assert.ok(seen.every((entry) => entry.requireExactRunHead === true));
  assert.ok(calls.includes(`repos/tutur3u/platform/compare/${HEAD}...${HEAD}`));
  // Leaving the dispatch seal out verifies only the listed two.
  seen.length = 0;
  const two = prepareLeftoverSeals(runIds.slice(0, 2), options);
  assert.equal(two.leftoverSeals.length, 2);
  assert.deepEqual(
    seen.map((entry) => entry.runId),
    runIds.slice(0, 2)
  );
  // Two listed runs of one sha are still refused.
  shas[MIDDLE_RUN] = HEAD;
  assert.throws(() => prepareLeftoverSeals(runIds, options), REFUSED_SEAL);
});

test('preparePublish records leftover seals in the 0600 plan only when named', (t) => {
  const f = fixtureApp(t);
  const directory = join(f.root, 'run');
  mkdirSync(directory);
  const gh = ([, path]) => {
    if (path.endsWith('/git/ref/heads/production'))
      return {
        ref: 'refs/heads/production',
        object: { type: 'commit', sha: HEAD },
      };
    if (path.includes('ci-register.yaml')) return { workflow_runs: [] };
    if (path.endsWith(`/actions/runs/${LEFTOVER_RUN}`))
      return { display_title: `Web vinext families ${SHA}` };
    if (path.endsWith('/actions/runs/1'))
      return { id: 1, run_attempt: 1, run_started_at: '2026-12-08T10:00:00Z' };
    if (path.includes('/compare/')) return { status: 'ahead' };
    return assert.fail(`Unexpected read ${path}`);
  };
  const verify = (options) => {
    if (options.runId === SEAL_RUN)
      return {
        families: ['dashboard'],
        receipt: { families: { dashboard: { sealSha256: 'e'.repeat(64) } } },
        run: { created_at: '2026-12-08T09:00:00Z' },
      };
    return verified();
  };
  const plan = preparePublish({
    sha: HEAD,
    runId: SEAL_RUN,
    families: 'dashboard',
    directory,
    gh,
    verify,
    acceptLeftovers: { dashboard: CHAIN },
    leftoverRuns: [LEFTOVER_RUN],
    currentRunId: '1',
  });
  assert.equal(plan.leftoverSeals[0].runId, LEFTOVER_RUN);
  assert.deepEqual(
    JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'))
      .leftoverSeals,
    plan.leftoverSeals
  );
});

test('publish re-verifies each prepared leftover seal and its digest', (t) => {
  const f = fixtureApp(t, { family: 'dashboard' });
  const directory = join(f.root, 'run');
  const outDir = join(
    directory,
    'leftover-seals',
    LEFTOVER_RUN,
    'sealed',
    f.family
  );
  sealFamily({ appDir: f.app, family: f.family, sha: SHA, outDir });
  const { sealSha256 } = verifySealedFamily(outDir, SHA, {
    expectedFamily: f.family,
  });
  const plan = (digest = sealSha256, runId = LEFTOVER_RUN) => ({
    targets: [{ family: 'dashboard' }],
    leftoverSeals: [
      {
        runId,
        sha: SHA,
        createdAt: '2026-12-07T20:33:33Z',
        families: { dashboard: digest },
      },
    ],
  });
  const loaded = loadLeftoverSeals(plan(), directory, dispatch);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].targets.dashboard.digest, sealSha256);
  assert.equal(loaded[0].targets.dashboard.seal.sha, SHA);
  assert.equal(loaded[0].createdAt, '2026-12-07T20:33:33Z');
  assert.throws(
    () => loadLeftoverSeals(plan('0'.repeat(64)), directory, dispatch),
    /Prepared leftover seal digest changed/u
  );
  assert.throws(
    () => loadLeftoverSeals(plan(sealSha256, '1'), directory, dispatch),
    /Prepared leftover seals changed/u
  );
  assert.throws(
    () =>
      loadLeftoverSeals(
        { targets: [{ family: 'dashboard' }] },
        directory,
        dispatch
      ),
    /Prepared leftover seals changed/u
  );
  writeFileSync(join(outDir, 'seal.json'), '{}');
  assert.throws(() => loadLeftoverSeals(plan(), directory, dispatch));
  assert.equal(
    loadLeftoverSeals(plan(), directory, {
      ...dispatch,
      VINEXT_ACCEPT_LEFTOVERS: `dashboard=${NAMED}`,
      VINEXT_LEFTOVER_SEAL_RUN_IDS: '',
    }),
    undefined
  );
});

test('the workflow wires leftover_seal_run_ids from dispatch input to the publisher only', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/web-vinext-families-publish.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const dispatchInputs = workflow
    .split('  workflow_dispatch:\n')[1]
    ?.split('\npermissions:')[0];
  assert.match(
    dispatchInputs ?? '',
    / {6}leftover_seal_run_ids:\n(?: {8}.+\n)*? {8}type: string\n {8}default: ''\n/u
  );
  assert.match(
    workflow,
    / {6}leftover_seal_run_ids: \$\{\{ steps\.admit\.outputs\.leftover_seal_run_ids \}\}\n/u
  );
  assert.match(
    workflow,
    / {10}VINEXT_LEFTOVER_SEAL_RUN_IDS: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.leftover_seal_run_ids \|\| '' \}\}\n/u
  );
  assert.equal(
    [
      ...workflow.matchAll(
        / {10}VINEXT_LEFTOVER_SEAL_RUN_IDS: \$\{\{ needs\.admission\.outputs\.leftover_seal_run_ids \}\}\n/gu
      ),
    ].length,
    2
  );
  assert.equal(
    [...workflow.matchAll(/inputs\.leftover_seal_run_ids/gu)].length,
    1,
    'Only the admission step may read the raw input'
  );
  assert.match(
    readFileSync(
      new URL('./web-vinext-hosted-publish.mjs', import.meta.url),
      'utf8'
    ),
    /`leftover_seal_run_ids=\$\{resolved\.leftoverSealRunIds \?\? ''\}`/u
  );
});

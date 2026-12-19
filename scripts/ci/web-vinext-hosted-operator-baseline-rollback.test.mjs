import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  ENTRY,
  named,
  NOW,
  predecessor,
  SEAL_RUN_ID,
  SEAL_SHA,
} from './web-vinext-hosted-operator-baseline.fixture.mjs';
import {
  loadOperatorBaseline,
  OPERATOR_BASELINE_FAILURES as FAIL,
  operatorBaselineRestoreSha,
  prepareOperatorBaseline,
} from './web-vinext-hosted-operator-baseline.mjs';
import { resolveTriggerAdmission } from './web-vinext-hosted-publish.mjs';
import {
  restoreWebVersion,
  rollbackPlan,
} from './web-vinext-hosted-rollback.mjs';
import { verifySealedFamily } from './web-vinext-sealed-artifact.mjs';
import { fixtureApp, SHA } from './web-vinext-seal.fixture.mjs';
import { sealFamily } from './web-vinext-seal.mjs';

const HEAD = 'f'.repeat(40);
const RELEASED = 'e'.repeat(40);
const CANDIDATE = '00000000-0000-4000-8000-0000000000e1';
const PROMOTION = '00000000-0000-4000-8000-0000000000e2';
const RESTORED = '00000000-0000-4000-8000-0000000000e3';
const refusal = (text) =>
  new RegExp(`^(?:Assertion)?Error[^:]*: ${text}$`, 'u');
const dispatch = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  VINEXT_INDEPENDENT_RELEASE: 'true',
  VINEXT_OPERATOR_BASELINE: `api-core=${ENTRY.version}`,
  VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: SEAL_RUN_ID,
};

test('the restore SHA is the proven build of the listed edit, nothing else', () => {
  const restore = (version, sha = SEAL_SHA, family = 'api-core') =>
    operatorBaselineRestoreSha(family, version, sha);
  assert.equal(restore(named()), SEAL_SHA);
  // Expiry does not apply: a rollback must still work after the window.
  const stamp = (v) =>
    v.resources.bindings.find(
      ({ name }) => name === 'PLATFORM_DEPLOYMENT_STAMP'
    );
  for (const [label, run] of [
    ['other family', () => restore(named(), SEAL_SHA, 'api-ops')],
    ['predecessor', () => restore(predecessor())],
    ['unlisted', () => restore(named(ENTRY, (v) => (v.id = CANDIDATE)))],
    ['missing', () => restore(undefined)],
    ['short sha', () => restore(named(), SEAL_SHA.slice(0, 12))],
    ['other sha', () => restore(named(), HEAD)],
    [
      'message',
      () =>
        restore(
          named(ENTRY, (v) => (v.annotations['workers/message'] = 'vinext'))
        ),
    ],
    [
      'tag',
      () => restore(named(ENTRY, (v) => (v.annotations['workers/tag'] = 'x'))),
    ],
    [
      'header',
      () =>
        restore(
          named(
            ENTRY,
            (v) => (v.resources.script_runtime.assets.raw_headers = '')
          )
        ),
    ],
    ['stamp', () => restore(named(ENTRY, (v) => (stamp(v).text = 'x')))],
    ['stamp type', () => restore(named(ENTRY, (v) => (stamp(v).type = 'x')))],
    ['no resources', () => restore(named(ENTRY, (v) => delete v.resources))],
  ])
    assert.throws(run, refusal(FAIL.rollback), label);
});

const receipt = (preimage) => ({
  runIdentity: '123',
  sha: RELEASED,
  verifiedAt: '2026-12-18T09:00:00.000Z',
  families: {
    'api-core': {
      status: 'live',
      preimage: { version: ENTRY.version, deployment: PROMOTION, ...preimage },
      candidateVersion: CANDIDATE,
      promoteDeployment: PROMOTION,
    },
  },
});
const input = { family: 'api-core', runId: '123' };

test('a rollback plan carries the receipt build only when it is a SHA', () => {
  const plan = rollbackPlan(receipt({ operatorBaselineSha: SEAL_SHA }), input);
  assert.equal(plan.priorOperatorBaselineSha, SEAL_SHA);
  assert.equal(
    Object.hasOwn(rollbackPlan(receipt(), input), 'priorOperatorBaselineSha'),
    false
  );
  for (const bad of ['', 'x', SEAL_SHA.toUpperCase(), 1])
    assert.throws(() =>
      rollbackPlan(receipt({ operatorBaselineSha: bad }), input)
    );
});

test('a rollback to the listed edit restores it with the receipt build', async () => {
  const plan = rollbackPlan(receipt({ operatorBaselineSha: SEAL_SHA }), input);
  let active = {
    id: PROMOTION,
    versions: [{ version_id: CANDIDATE, percentage: 100 }],
  };
  const records = [];
  const provider = {
    active: async () => active,
    version: async (_family, id) => {
      assert.equal(id, ENTRY.version);
      return named();
    },
    versionIdentity: async (_family, id) => {
      assert.equal(id, CANDIDATE, 'the edit has no build annotations');
      return RELEASED;
    },
    assign: async (target, _expected, shares, _mark, { onAccepted }) => {
      assert.equal(target.seal.sha, SEAL_SHA);
      assert.deepEqual(shares, { [ENTRY.version]: 100 });
      active = {
        id: RESTORED,
        versions: [{ version_id: ENTRY.version, percentage: 100 }],
      };
      onAccepted(RESTORED);
      return active;
    },
    smoke: async (target) => assert.equal(target.seal.sha, SEAL_SHA),
  };
  await restoreWebVersion(
    plan,
    provider,
    (record) => records.push(record),
    undefined,
    async () => {}
  );
  assert.deepEqual(
    records.map(({ status, restoredSha }) => [status, restoredSha]),
    [
      ['armed', SEAL_SHA],
      ['accepted', SEAL_SHA],
      ['verified', SEAL_SHA],
    ]
  );
  // A changed edit is refused before any write.
  active = {
    id: PROMOTION,
    versions: [{ version_id: CANDIDATE, percentage: 100 }],
  };
  provider.version = async () =>
    named(ENTRY, (v) => (v.annotations['workers/tag'] = 'x'));
  provider.assign = () => assert.fail('unexpected write');
  await assert.rejects(
    restoreWebVersion(plan, provider, () => {}),
    refusal(FAIL.rollback)
  );
});

test('prepare verifies the named seal and load returns the hook for it', (t) => {
  const f = fixtureApp(t, { family: 'api-core' });
  const directory = join(f.root, 'run');
  const outDir = join(
    directory,
    'leftover-seals',
    SEAL_RUN_ID,
    'sealed',
    'api-core'
  );
  sealFamily({ appDir: f.app, family: 'api-core', sha: SHA, outDir });
  const { sealSha256 } = verifySealedFamily(outDir, SHA, {
    expectedFamily: 'api-core',
  });
  const gh = ([, path]) => {
    if (path.endsWith(`/actions/runs/${SEAL_RUN_ID}`))
      return { display_title: `Web vinext families ${SHA}` };
    if (path.endsWith(`/compare/${SHA}...${HEAD}`)) return { status: 'ahead' };
    return assert.fail(`Unexpected read ${path}`);
  };
  const verify = (options) => {
    assert.equal(options.runId, SEAL_RUN_ID);
    assert.equal(
      options.outDir,
      join(directory, 'leftover-seals', SEAL_RUN_ID)
    );
    return {
      receipt: { families: { 'api-core': { sealSha256 } } },
      run: { id: Number(SEAL_RUN_ID), created_at: '2026-12-17T11:00:00Z' },
    };
  };
  const prepared = prepareOperatorBaseline(dispatch, ['api-core'], {
    sha: HEAD,
    directory,
    gh,
    verify,
    now: NOW,
  });
  assert.deepEqual(prepared.operatorBaselineSeal, {
    runId: SEAL_RUN_ID,
    sha: SHA,
    createdAt: '2026-12-17T11:00:00Z',
    families: { 'api-core': sealSha256 },
  });
  const plan = { families: { 'api-core': 'a'.repeat(64) }, ...prepared };
  const hook = loadOperatorBaseline(plan, directory, dispatch, () => NOW);
  assert.equal(hook.family, 'api-core');
  assert.equal(typeof hook.prove, 'function');
  assert.equal(typeof hook.recheck, 'function');
  const unset = { ...dispatch, VINEXT_OPERATOR_BASELINE: '' };
  assert.deepEqual(
    prepareOperatorBaseline(
      { ...unset, VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: '' },
      ['api-core'],
      { gh: assert.fail, now: NOW }
    ),
    {}
  );
});

test('a rollback dispatch with operator inputs is refused before GitHub', () => {
  assert.throws(
    () =>
      resolveTriggerAdmission(
        {
          ...dispatch,
          GITHUB_REF: 'refs/heads/main',
          VINEXT_INDEPENDENT_RELEASE: '',
          VINEXT_FAMILIES: 'api-core',
          VINEXT_ROLLBACK_RUN_ID: '50000000000',
        },
        () => assert.fail('a rollback with operator inputs reached GitHub')
      ),
    refusal(FAIL.input)
  );
});

test('the workflow passes the operator inputs from dispatch to each step', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/web-vinext-families-publish.yaml',
      import.meta.url
    ),
    'utf8'
  );
  for (const [name, input] of [
    ['VINEXT_OPERATOR_BASELINE', 'operator_baseline'],
    ['VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID', 'operator_baseline_seal_run_id'],
  ]) {
    assert.ok(
      workflow.includes(
        `          ${name}: \${{ github.event_name == 'workflow_dispatch' && inputs.${input} || '' }}\n`
      ),
      name
    );
    assert.ok(
      workflow.includes(
        `      ${input}: \${{ steps.admit.outputs.${input} }}\n`
      ),
      input
    );
    assert.equal(
      workflow.split(
        `          ${name}: \${{ needs.admission.outputs.${input} }}\n`
      ).length - 1,
      2,
      `${name} reaches prepare and publish`
    );
  }
});

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  acceptLeftoversInput,
  acceptsNamedLeftover,
  formatAcceptLeftovers,
  LEFTOVER_ACCEPT_REFUSED,
  LEFTOVER_CHECKS,
  namedLeftoverChecks,
  parseAcceptLeftovers,
  versionModuleDigests,
} from './web-vinext-hosted-accept.mjs';
import {
  current,
  deployment,
  FAMILY,
  MODULE_BYTES,
  NEXT,
  PRIOR,
  providerFixture,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  publishFamilies,
  resolveTriggerAdmission,
} from './web-vinext-hosted-publish.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

const AUTHOR = 'hosted-publisher';
const DIGEST = 'd'.repeat(64);
const NAMED = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000009';
const SEAL_RUN = '47912778022';
const REFUSED = new RegExp(LEFTOVER_ACCEPT_REFUSED, 'u');
const INACTIVE_SECRETS = /Cannot verify secret inheritance/u;

const serving = {
  ...structuredClone(current),
  metadata: { author_id: AUTHOR },
};
// The upload a stopped run left behind: tagged for this seal, never deployed.
const named = (edit = () => {}) => {
  const next = version(NAMED, current.number + 1, NEXT, {
    'workers/message': `vinext ${FAMILY} ${NEXT}`,
    'workers/tag': DIGEST,
    'workers/triggered_by': 'version_upload',
  });
  next.metadata = { created_on: '2026-12-07T20:55:16Z', author_id: AUTHOR };
  edit(next);
  return next;
};
const target = { family: FAMILY, digest: DIGEST, seal: { sha: NEXT } };
const expectedModules = { 'index.mjs': sha256(MODULE_BYTES) };
const proof = (edit = () => {}) => {
  const value = {
    id: NAMED,
    target: structuredClone(target),
    current: structuredClone(serving),
    projected: named(),
    history: [deployment],
    recent: { items: [{ id: NAMED }, { id: current.id }] },
    expectedModules: { ...expectedModules },
    liveModules: { ...expectedModules },
  };
  edit(value);
  return value;
};
const moduleRead = (edit = () => {}) => {
  const result = {
    id: NAMED,
    main_module: 'index.mjs',
    modules: [
      {
        name: 'index.mjs',
        content_type: 'application/javascript+module',
        content_base64: Buffer.from(MODULE_BYTES).toString('base64'),
      },
    ],
  };
  edit(result);
  return result;
};

test('accept_leftovers parses exact family=version pairs from the allowlist', () => {
  const families = ['api-ops', 'dashboard'];
  assert.deepEqual(parseAcceptLeftovers('', families), {});
  assert.deepEqual(parseAcceptLeftovers(undefined, families), {});
  const parsed = parseAcceptLeftovers(
    ` api-ops=${NAMED}, dashboard=${OTHER}`,
    families
  );
  assert.deepEqual(parsed, { 'api-ops': NAMED, dashboard: OTHER });
  assert.equal(
    formatAcceptLeftovers(parsed),
    `api-ops=${NAMED},dashboard=${OTHER}`
  );
  for (const invalid of [
    'api-ops',
    `api-ops=${NAMED.slice(0, 8)}`,
    'api-ops=8CCB93F1-9445-4AFE-BB00-F5D489B78527',
    `api-ops=${NAMED},`,
    `api-ops=${NAMED},api-ops=${OTHER}`,
    `web-rest=${NAMED}`,
    `gateway=${NAMED}`,
    `__proto__=${NAMED}`,
    `api-ops=${NAMED}\ndashboard=${OTHER}`,
  ]) {
    assert.throws(() => parseAcceptLeftovers(invalid, families), invalid);
  }
});

test('accept_leftovers is dispatch-only and requires the sha + seal_run_id republish', () => {
  const dispatch = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    VINEXT_PRODUCTION_SHA: NEXT,
    VINEXT_SEAL_RUN_ID: SEAL_RUN,
    VINEXT_ACCEPT_LEFTOVERS: `${FAMILY}=${NAMED}`,
  };
  assert.deepEqual(acceptLeftoversInput(dispatch, [FAMILY]), {
    [FAMILY]: NAMED,
  });
  assert.deepEqual(
    acceptLeftoversInput({ ...dispatch, GITHUB_EVENT_NAME: 'workflow_run' }, [
      FAMILY,
    ]),
    {}
  );
  for (const edit of [
    { VINEXT_PRODUCTION_SHA: '' },
    { VINEXT_PRODUCTION_SHA: NEXT.slice(0, 12) },
    { VINEXT_SEAL_RUN_ID: '' },
    { VINEXT_INDEPENDENT_RELEASE: 'true' },
    { VINEXT_ROLLBACK_RUN_ID: '47918196116' },
  ]) {
    assert.throws(() =>
      acceptLeftoversInput({ ...dispatch, ...edit }, [FAMILY])
    );
  }
});

test('admission carries the canonical accept_leftovers only for a production republish', () => {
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
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    VINEXT_PRODUCTION_SHA: NEXT,
    VINEXT_SEAL_RUN_ID: SEAL_RUN,
    VINEXT_FAMILIES: `api-core,${FAMILY}`,
    VINEXT_ACCEPT_LEFTOVERS: ` ${FAMILY}=${NAMED} `,
  };
  assert.equal(
    resolveTriggerAdmission(env, gh).acceptLeftovers,
    `${FAMILY}=${NAMED}`
  );
  assert.equal(
    resolveTriggerAdmission({ ...env, VINEXT_ACCEPT_LEFTOVERS: '' }, gh)
      .acceptLeftovers,
    ''
  );
  assert.throws(() =>
    resolveTriggerAdmission(
      { ...env, VINEXT_ACCEPT_LEFTOVERS: `web-rest=${NAMED}` },
      gh
    )
  );
  assert.throws(
    () =>
      resolveTriggerAdmission(
        { ...env, VINEXT_ROLLBACK_RUN_ID: '47918196116' },
        () => assert.fail('a rollback with accept_leftovers reached GitHub')
      ),
    /accept_leftovers requires/u
  );
});

test('the workflow wires accept_leftovers from dispatch input to the publisher only', () => {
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
    / {6}accept_leftovers:\n(?: {8}.+\n)*? {8}type: string\n {8}default: ''\n/u
  );
  assert.match(
    workflow,
    / {6}accept_leftovers: \$\{\{ steps\.admit\.outputs\.accept_leftovers \}\}\n/u
  );
  const admit = workflow
    .split('      - name: Verify the exact production ref')[1]
    ?.split('\n  publish:')[0];
  assert.match(
    admit ?? '',
    / {10}VINEXT_ACCEPT_LEFTOVERS: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.accept_leftovers \|\| '' \}\}\n/u
  );
  const publish = workflow
    .split('      - name: Stage, prove and publish the approved families')[1]
    ?.split('      - uses:')[0];
  assert.match(
    publish ?? '',
    / {10}VINEXT_ACCEPT_LEFTOVERS: \$\{\{ needs\.admission\.outputs\.accept_leftovers \}\}\n/u
  );
  assert.deepEqual(
    [...workflow.matchAll(/inputs\.accept_leftovers/gu)].length,
    1,
    'Only the admission step may read the raw input'
  );
  assert.match(
    readFileSync(
      new URL('./web-vinext-hosted-publish.mjs', import.meta.url),
      'utf8'
    ),
    /`accept_leftovers=\$\{resolved\.acceptLeftovers \?\? ''\}`/u
  );
});

test('Workers API module readback maps strict base64 modules to digests', () => {
  assert.deepEqual(versionModuleDigests(moduleRead(), NAMED), expectedModules);
  for (const edit of [
    (result) => (result.id = OTHER),
    (result) => (result.main_module = 'worker.mjs'),
    (result) => delete result.modules,
    (result) => result.modules.push({ ...result.modules[0] }),
    (result) => (result.modules[0].name = ''),
    (result) => delete result.modules[0].content_base64,
    (result) =>
      (result.modules[0].content_base64 = result.modules[0].content_base64
        .replace(/=+$/u, '')
        .concat('!')),
  ]) {
    assert.throws(() => versionModuleDigests(moduleRead(edit), NAMED));
  }
});

test('a named leftover is accepted when every check holds', () => {
  const checks = namedLeftoverChecks(proof());
  assert.deepEqual(Object.keys(checks), [...LEFTOVER_CHECKS]);
  assert.ok(LEFTOVER_CHECKS.every((name) => checks[name] === true));
  assert.equal(acceptsNamedLeftover(checks), true);
});

test('a named leftover is refused when any single check fails', () => {
  const cases = {
    named: [
      (value) => (value.id = OTHER),
      (value) => (value.projected = structuredClone(value.current)),
    ],
    latest: [
      (value) => (value.recent.items = [{ id: NAMED }, { id: OTHER }]),
      (value) => (value.recent.items = [{ id: OTHER }, { id: NAMED }]),
      (value) => (value.recent.items = [{ id: NAMED }]),
      (value) => delete value.recent,
    ],
    directSuccessor: [
      (value) => (value.projected.number = current.number + 2),
      (value) => (value.current.number = undefined),
    ],
    undeployed: [
      (value) =>
        value.history.push({
          id: OTHER,
          versions: [
            { version_id: current.id, percentage: 100 },
            { version_id: NAMED, percentage: 0 },
          ],
        }),
      (value) =>
        (value.history = [
          { id: OTHER, versions: [{ version_id: NAMED, percentage: 100 }] },
          deployment,
        ]),
      (value) => (value.history = []),
    ],
    sameUploader: [
      (value) => (value.projected.metadata.author_id = 'someone-else'),
      (value) => delete value.projected.metadata,
      (value) => {
        value.projected.metadata.author_id = '';
        value.current.metadata.author_id = '';
      },
    ],
    sealTag: [
      (value) => (value.projected.annotations['workers/tag'] = 'b'.repeat(64)),
      (value) => (value.target.digest = 'b'.repeat(64)),
    ],
    buildMessage: [
      (value) =>
        (value.projected.annotations['workers/message'] =
          `vinext ${FAMILY} ${PRIOR}`),
      (value) =>
        (value.projected.annotations['workers/message'] =
          `vinext api-core ${NEXT}`),
      (value) => (value.target.seal.sha = PRIOR),
    ],
    moduleBytes: [
      (value) =>
        (value.liveModules = { 'index.mjs': sha256('export default 1;\n') }),
      (value) =>
        (value.liveModules = {
          ...value.liveModules,
          'chunk.js': sha256(''),
        }),
      (value) => (value.liveModules = {}),
      (value) => delete value.liveModules,
      (value) => (value.expectedModules = {}),
    ],
  };
  assert.deepEqual(Object.keys(cases).sort(), [...LEFTOVER_CHECKS].sort());
  for (const [check, edits] of Object.entries(cases)) {
    for (const edit of edits) {
      const checks = namedLeftoverChecks(proof(edit));
      assert.equal(checks[check], false, `${check}: ${edit}`);
      assert.equal(acceptsNamedLeftover(checks), false, `${check}: ${edit}`);
    }
  }
});

const workerVersions = (result = moduleRead()) => ({
  [`${NAMED}?include=modules`]: result,
});

test('snapshot accepts a named, byte-proven leftover and the upload follows it', async (t) => {
  const projected = named();
  const fixture = providerFixture(t, {
    baseline: serving,
    projected,
    workerVersions: workerVersions(),
    providerOptions: { acceptLeftovers: { [FAMILY]: NAMED } },
  });
  const before = await fixture.provider.snapshot(fixture.target);
  assert.equal(before.latestId, NAMED);
  assert.deepEqual(before.acceptedLeftover, {
    version: NAMED,
    accepted: true,
    checks: Object.fromEntries(LEFTOVER_CHECKS.map((name) => [name, true])),
  });
  assert.equal((await fixture.upload(before)).id, fixture.candidate.id);
});

test('snapshot refuses a named leftover whose provider bytes differ from the seal', async (t) => {
  const fixture = providerFixture(t, {
    baseline: serving,
    projected: named(),
    workerVersions: workerVersions(
      moduleRead((result) => {
        result.modules[0].content_base64 = Buffer.from(
          'export default 1;\n'
        ).toString('base64');
      })
    ),
    providerOptions: { acceptLeftovers: { [FAMILY]: NAMED } },
  });
  const error = await fixture.provider.snapshot(fixture.target).then(
    () => assert.fail('a byte mismatch was accepted'),
    (reason) => reason
  );
  assert.match(error.message, REFUSED);
  assert.equal(error.leftoverAcceptance.accepted, false);
  assert.equal(error.leftoverAcceptance.checks.moduleBytes, false);
  assert.equal(error.leftoverAcceptance.checks.sealTag, true);
});

test('snapshot refuses a named family that has no leftover without reading modules', async (t) => {
  const fixture = providerFixture(t, {
    baseline: serving,
    providerOptions: { acceptLeftovers: { [FAMILY]: NAMED } },
  });
  const error = await fixture.provider.snapshot(fixture.target).then(
    () => assert.fail('a named family at latest == serving was accepted'),
    (reason) => reason
  );
  assert.match(error.message, REFUSED);
  assert.equal(error.leftoverAcceptance.checks.named, false);
  assert.equal(error.leftoverAcceptance.checks.moduleBytes, false);
});

test('an unnamed leftover still needs a receipt while another family is named', async (t) => {
  const fixture = providerFixture(t, {
    baseline: serving,
    projected: named(),
    workerVersions: workerVersions(),
    providerOptions: { acceptLeftovers: { 'api-ops': NAMED } },
  });
  await assert.rejects(
    fixture.provider.snapshot(fixture.target),
    INACTIVE_SECRETS
  );
  const unchanged = providerFixture(t, { baseline: serving });
  const before = await unchanged.provider.snapshot(unchanged.target);
  assert.equal(before.acceptedLeftover, undefined);
});

test('the receipt records the fixed refusal check and every acceptance check', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'vinext-accept-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const receiptPath = join(directory, 'receipt.json');
  const checks = namedLeftoverChecks(
    proof((value) => (value.liveModules = {}))
  );
  const plan = {
    sha: NEXT,
    runId: SEAL_RUN,
    targets: [{ family: FAMILY, digest: DIGEST, seal: { sha: NEXT } }],
  };
  const refusing = {
    snapshot: async () => {
      throw Object.assign(new Error(LEFTOVER_ACCEPT_REFUSED), {
        leftoverAcceptance: { version: NAMED, accepted: false, checks },
      });
    },
  };
  await assert.rejects(
    publishFamilies(plan, {
      provider: refusing,
      directory,
      receiptPath,
      checkPin: () => {},
      runIdentity: '1',
    })
  );
  const refused = JSON.parse(readFileSync(receiptPath, 'utf8')).families[
    FAMILY
  ];
  assert.equal(refused.failureCheck, 'leftover-accept-refused');
  assert.equal(refused.failurePhase, 'reading-preimage');
  assert.deepEqual(refused.leftoverAcceptance, {
    version: NAMED,
    accepted: false,
    checks,
  });

  const accepted = {
    version: NAMED,
    accepted: true,
    checks: namedLeftoverChecks(proof()),
  };
  const accepting = {
    snapshot: async () => ({
      sha: PRIOR,
      version: serving,
      deployment,
      acceptedLeftover: accepted,
    }),
  };
  await assert.rejects(
    publishFamilies(plan, {
      provider: accepting,
      directory,
      receiptPath,
      checkPin: () => {
        throw new Error('stop before upload');
      },
      runIdentity: '2',
    })
  );
  const leg = JSON.parse(readFileSync(receiptPath, 'utf8')).families[FAMILY];
  assert.equal(leg.status, 'preimage-armed');
  assert.deepEqual(leg.leftoverAcceptance, accepted);
});

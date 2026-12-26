import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertLatestSource,
  createdInWindow,
  LEFTOVER_ACCEPT_REFUSED,
} from './web-vinext-hosted-accept.mjs';
import {
  DIGEST,
  expectedModules,
  moduleRead,
  NAMED,
  named,
  REFUSED,
  SEAL_RUN,
  serving,
  target,
  WINDOW,
} from './web-vinext-hosted-accept.fixture.mjs';
import { errorCategory } from './web-vinext-hosted-log.mjs';
import {
  deployment,
  FAMILY,
  NEXT,
  PRIOR,
  providerFixture,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  preparePublish,
  publishFamilies,
} from './web-vinext-hosted-publish.mjs';
import { loadFailedPublishReceipts } from './web-vinext-hosted-rollback.mjs';

const at = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();
const windowed = (createdOn, window = WINDOW) =>
  createdInWindow({
    current: serving,
    projected: named((next) => (next.metadata.created_on = createdOn)),
    window,
  });

test('the acceptance window includes both GitHub edges and nothing outside', () => {
  assert.equal(windowed(WINDOW.sealRunCreatedAt), true);
  assert.equal(windowed(WINDOW.runStartedAt), true);
  assert.equal(windowed(at(WINDOW.sealRunCreatedAt, -1)), false);
  assert.equal(windowed(at(WINDOW.runStartedAt, 1)), false);
  assert.equal(windowed(serving.metadata.created_on), false);
  assert.equal(
    windowed(WINDOW.sealRunCreatedAt, {
      ...WINDOW,
      sealRunCreatedAt: serving.metadata.created_on,
    }),
    true
  );
  for (const window of [
    null,
    { ...WINDOW, sealRunCreatedAt: undefined },
    { ...WINDOW, runStartedAt: 'yesterday' },
    { ...WINDOW, runStartedAt: 1_765_000_000_000 },
  ]) {
    assert.equal(windowed(WINDOW.sealRunCreatedAt, window), false);
  }
});

test('the log category names only fixed messages or safe error classes', () => {
  const fixed = new Set(['Version module readback failed']);
  assert.equal(
    errorCategory(new Error('Version module readback failed'), fixed),
    'Version module readback failed'
  );
  assert.equal(
    errorCategory(new Error('Authorization: Bearer abc ?token=1'), fixed),
    'Error'
  );
  assert.equal(errorCategory(new TypeError('body {"secret":1}')), 'TypeError');
  const custom = Object.assign(new Error('x'), { name: 'Bearer abc' });
  assert.equal(errorCategory(custom), 'unclassified');
  assert.equal(errorCategory('a thrown string'), 'unclassified');
});

const latestSource = (overrides) =>
  assertLatestSource({
    named: NAMED,
    target: structuredClone(target),
    current: structuredClone(serving),
    projected: named(),
    history: [deployment],
    expectedModules: { ...expectedModules },
    window: { ...WINDOW },
    recent: async () => ({ items: [{ id: NAMED }, { id: serving.id }] }),
    readModules: async () => moduleRead(),
    ...overrides,
  });

test('an unreadable listing logs its family, phase and fixed category only', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const error = await latestSource({
    recent: async () => {
      throw new Error('{"errors":[{"message":"Bearer abc"}]} ?token=1');
    },
    readModules: async () => assert.fail('modules read before the listing'),
  }).then(() => assert.fail('an unreadable listing was accepted'), String);
  assert.match(error, REFUSED);
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [[`Vinext ${FAMILY}: named leftover recent read unavailable (Error)`]]
  );
});

test('an unreadable module set logs the modules phase and fixed category', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  await assert.rejects(
    latestSource({
      readModules: async () => {
        throw new Error('Version module readback failed');
      },
    }),
    REFUSED
  );
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      [
        `Vinext ${FAMILY}: named leftover modules read unavailable (Version module readback failed)`,
      ],
    ]
  );
  warn.mock.resetCalls();
  assert.equal((await latestSource()).accepted, true);
  assert.equal(warn.mock.callCount(), 0);
});

test('a skipped publish receipt logs its run id and fixed category only', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const run = (id) => ({
    id,
    repository: { full_name: 'tutur3u/platform' },
    head_repository: { full_name: 'tutur3u/platform' },
    path: '.github/workflows/web-vinext-families-publish.yaml',
    head_branch: 'main',
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'failure',
    run_attempt: 1,
  });
  const gh = ([, path]) => {
    if (path.includes('/workflows/')) {
      return { workflow_runs: [run(101), run(102)] };
    }
    if (path.includes('/runs/101/'))
      throw new Error('gh: HTTP 404 token=abc https://api.github.com/x?y=1');
    return { artifacts: [] };
  };
  assert.deepEqual(
    loadFailedPublishReceipts({ runnerTemp: '/unused', currentRunId: 1, gh }),
    []
  );
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      ['Vinext publish receipt of run 101 unavailable (Error)'],
      [
        'Vinext publish receipt of run 102 unavailable (Expected one available publish receipt)',
      ],
    ]
  );
});

test('the named path runs only after the settings projection admits the leftover', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const projected = named((next) =>
    next.resources.bindings.push({ type: 'secret_text', name: 'EXTRA' })
  );
  const fixture = providerFixture(t, {
    baseline: serving,
    projected,
    workerVersions: {},
    providerOptions: {
      acceptLeftovers: { [FAMILY]: NAMED },
      acceptWindow: WINDOW,
    },
  });
  const error = await fixture.provider.snapshot(fixture.target).then(
    () => assert.fail('a projection mismatch reached acceptance'),
    (reason) => reason
  );
  assert.doesNotMatch(error.message, REFUSED);
  assert.equal(error.leftoverAcceptance, undefined);
});

test('one refused family stops every family before any upload', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'vinext-accept-all-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const receiptPath = join(directory, 'receipt.json');
  const plan = {
    sha: NEXT,
    runId: SEAL_RUN,
    targets: ['api-core', FAMILY].map((family) => ({
      family,
      digest: DIGEST,
      seal: { sha: NEXT },
    })),
  };
  const refusals = {
    'named refused': Object.assign(new Error(LEFTOVER_ACCEPT_REFUSED), {
      leftoverAcceptance: { version: NAMED, accepted: false, checks: {} },
    }),
    'unnamed leftover': new Error(
      'Cannot verify secret inheritance from the inactive latest version'
    ),
  };
  for (const [label, refusal] of Object.entries(refusals)) {
    const uploads = [];
    const provider = {
      snapshot: async ({ family }) => {
        if (family === FAMILY) throw refusal;
        return { sha: PRIOR, version: serving, deployment };
      },
      upload: async ({ family }) => uploads.push(family),
    };
    await assert.rejects(
      publishFamilies(plan, {
        provider,
        directory,
        receiptPath,
        checkPin: () => {},
        checkMounts: async () => {},
        runIdentity: label,
      }),
      label
    );
    assert.deepEqual(uploads, [], label);
    const { families } = JSON.parse(readFileSync(receiptPath, 'utf8'));
    assert.equal(families['api-core'].candidateVersion, undefined, label);
    assert.equal(families[FAMILY].failurePhase, 'reading-preimage', label);
  }
});

test('prepare reads the acceptance window only from this job’s Actions API reads', () => {
  const reads = [];
  const gh = ([, path]) => {
    reads.push(path);
    if (path.endsWith('/git/ref/heads/production'))
      return {
        ref: 'refs/heads/production',
        object: { type: 'commit', sha: NEXT },
      };
    if (path.includes('/workflows/ci-register.yaml/'))
      return { workflow_runs: [] };
    if (path.endsWith('/actions/runs/48000000001'))
      return {
        id: 48000000001,
        run_attempt: 1,
        run_started_at: WINDOW.runStartedAt,
      };
    if (path.endsWith('/actions/runs/48000000002'))
      return {
        id: 48000000002,
        run_attempt: 2,
        run_started_at: WINDOW.runStartedAt,
      };
    return assert.fail(`unexpected read ${path}`);
  };
  const directory = mkdtempSync(join(tmpdir(), 'vinext-accept-plan-'));
  try {
    const prepare = (overrides) =>
      preparePublish({
        sha: NEXT,
        runId: SEAL_RUN,
        families: FAMILY,
        directory,
        gh,
        currentRunId: '48000000001',
        verify: () => ({
          families: [FAMILY],
          receipt: { families: { [FAMILY]: { sealSha256: DIGEST } } },
          run: { id: Number(SEAL_RUN), created_at: WINDOW.sealRunCreatedAt },
        }),
        ...overrides,
      });
    assert.equal(prepare().acceptWindow, undefined);
    assert.ok(!reads.some((path) => path.endsWith('/runs/48000000001')));
    const plan = prepare({ acceptLeftovers: { [FAMILY]: NAMED } });
    assert.deepEqual(plan.acceptWindow, WINDOW);
    assert.deepEqual(
      JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'))
        .acceptWindow,
      WINDOW
    );
    assert.throws(
      () =>
        prepare({
          acceptLeftovers: { [FAMILY]: NAMED },
          currentRunId: '48000000002',
        }),
      /Current run identity unavailable/u
    );
    const unparsable = prepare({
      acceptLeftovers: { [FAMILY]: NAMED },
      verify: () => ({
        families: [FAMILY],
        receipt: { families: { [FAMILY]: { sealSha256: DIGEST } } },
        run: { id: Number(SEAL_RUN) },
      }),
    });
    assert.equal(unparsable.acceptWindow.sealRunCreatedAt, null);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

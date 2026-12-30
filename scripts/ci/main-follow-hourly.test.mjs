import assert from 'node:assert/strict';
import test from 'node:test';
import { reportDispatch, requireClaim } from './main-follow-tagger.mjs';
import {
  assertNoFailure,
  candidateEdges,
  matchesPlan,
  operationalHold,
  readTrain,
  touchesApp,
  trainCandidates,
  verifyMigrations,
} from './main-follow-hourly.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';
import {
  buildCatalogDispatch,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';

const sha = 'a'.repeat(40);
const base = 'b'.repeat(40);
const env = {
  MAIN_FOLLOW_DRIVER: 'enabled',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  MAIN_FOLLOW_APP: 'chat',
  MAIN_FOLLOW_SELECTED: 'chat',
  MAIN_FOLLOW_NEWEST_GREEN_SHA: sha,
  MAIN_FOLLOW_BASE: base,
};

test('a manual dispatch can write only its selected app, candidate and live base', () => {
  const item = { app: 'chat', sha, observedCurrentSha: base };
  assert.ok(matchesPlan(item, env));
  for (const patch of [
    { app: 'inventory' },
    { sha: base },
    { observedCurrentSha: sha },
    { observedCurrentSha: null },
  ])
    assert.equal(matchesPlan({ ...item, ...patch }, env), false);
  for (const patch of [
    { MAIN_FOLLOW_DRIVER: '' },
    { GITHUB_EVENT_NAME: 'workflow_run' },
    { GITHUB_REF: 'refs/heads/fork' },
    { GITHUB_REPOSITORY: 'fork/platform' },
    { GITHUB_EVENT_NAME: 'schedule' },
    { MAIN_FOLLOW_APP: '' },
    { MAIN_FOLLOW_APP: 'finance' },
    { MAIN_FOLLOW_APP: 'web' },
  ])
    assert.throws(() => readTrain({ ...env, ...patch }));
  assert.deepEqual(
    readTrain({ ...env, GITHUB_EVENT_NAME: 'schedule', MAIN_FOLLOW_APP: '' }),
    { app: '' }
  );
});

test('manual serving apps require the requested app and live baseline', () => {
  for (const app of ['admin', 'contacts', 'track', 'learn']) {
    const manual = { ...env, MAIN_FOLLOW_APP: app, MAIN_FOLLOW_SELECTED: app };
    const train = readTrain(manual);
    assert.equal(operationalHold(train, app), null);
    assert.equal(operationalHold({ app: '' }, app), 'not enrolled');
    assert.equal(operationalHold(train, 'inventory'), 'outside manual scope');
    const item = buildCatalogDispatch({
      app,
      sha,
      observedCurrentSha: base,
      stopRevision: 0,
      dispatchId: app + ':' + sha + ':1:aaaaaaaaaaaa',
    });
    assert.equal(item.workflow, 'serving-workers-production.yaml');
    assert.equal(item.inputs.app, app);
    assert.equal(item.inputs.source_sha, sha);
    assert.equal(item.inputs.observed_current_sha, base);
    assert.ok(matchesPlan(item, manual));
    assert.equal(
      matchesPlan({ ...item, observedCurrentSha: null }, manual),
      false
    );
    assert.equal(
      matchesPlan({ ...item, observedCurrentSha: sha }, manual),
      false
    );
  }
  for (const app of ['calendar', 'mail', 'finance', 'tasks']) {
    assert.throws(() => readTrain({ ...env, MAIN_FOLLOW_APP: app }));
    assert.equal(operationalHold({ app: '' }, app), 'not enrolled');
  }
});

test('Pay stays outside scheduled and single-app driver runs', () => {
  const scheduled = readTrain({
    ...env,
    GITHUB_EVENT_NAME: 'schedule',
    MAIN_FOLLOW_APP: '',
  });
  assert.equal(operationalHold(scheduled, 'pay'), 'not enrolled');
  assert.equal(operationalHold(scheduled, 'chat'), null);
  assert.throws(() => readTrain({ ...env, MAIN_FOLLOW_APP: 'pay' }));
  assert.equal(
    CATALOG_BY_APP.pay.workflow,
    'satellite-workers-production.yaml'
  );
});

test('proven satellite publishers clear both policy holds; apps awaiting their owner stay held', () => {
  for (const app of ['inventory', 'marketing']) {
    const sharedWorkflow = CATALOG_BY_APP[app].workflow;
    const policy = checkAutomaticPublicationHold(app, { sharedWorkflow });
    assert.equal(policy.held, false, policy.reason);
  }
  for (const app of ['chat', 'forms', 'nova', 'workspace']) {
    const sharedWorkflow = CATALOG_BY_APP[app].workflow;
    const policy = checkAutomaticPublicationHold(app, { sharedWorkflow });
    assert.equal(policy.held, true, app);
    assert.match(policy.reason, /app owner has read the unreleased changes/u);
  }
});

test('migration comparison requires a successful production marker and identical paths', async () => {
  const marker = async (options) => {
    assert.deepEqual(options, {
      workflowName: 'supabase-production.yaml',
      refName: 'production',
      requireExplicitDeployment: true,
    });
    return base;
  };
  const dir = 'apps/database/supabase/migrations';
  const git = (args) => {
    assert.deepEqual(args.slice(-4), [base, sha, '--', dir]);
    assert.ok(args.includes('--no-renames'));
    return '';
  };
  assert.equal(await verifyMigrations(sha, git, marker), base);
  await assert.rejects(
    verifyMigrations(sha, git, async () => null),
    /marker/u
  );
  await assert.rejects(
    verifyMigrations(sha, () => 'old.sql\0new.sql\0', marker),
    /old.sql.*new.sql/u
  );
  await assert.rejects(
    verifyMigrations(
      sha,
      () => {
        throw new Error('unreadable tree');
      },
      marker
    ),
    /unreadable tree/u
  );
});

test('direct changes, transitive packages and relative imports affect the app', () => {
  const graph = {
    dependents: new Map([
      ['apps/chat', []],
      ['packages/ui', ['apps/chat']],
      ['packages/base', ['packages/ui']],
    ]),
  };
  const edges = { 'shared/': ['packages/ui'] };
  const affects = (path) => touchesApp('chat', [path], graph, edges);
  for (const file of ['apps/chat/a', 'packages/base/b', 'shared/c'])
    assert.ok(affects(file));
  for (const file of ['apps/forms/a', 'README.md', 'packages/other/b'])
    assert.equal(affects(file), false);
});

test('unknown, held, current and diverged bases cannot release', () => {
  const states = [
    { liveSha: null },
    { liveSha: sha },
    { liveSha: base, held: true },
    { liveSha: base, blockedByEnv: true },
    { liveSha: base },
  ];
  assert.deepEqual(
    trainCandidates({
      states,
      sha,
      git: () => sha,
      log: () => {},
    }),
    []
  );
});

test('a failed or cancelled release stops the entire row', () => {
  for (const outcome of ['failed', 'cancelled']) {
    assert.throws(
      () =>
        assertNoFailure([
          { app: 'chat' },
          { app: 'lms', lastOutcome: { outcome } },
        ]),
      /lms/u
    );
  }
  assertNoFailure([{ lastOutcome: { outcome: 'succeeded' } }]);
});

test('extra edges come from the selected candidate', () => {
  const edges = candidateEdges(([command, ref]) => {
    assert.equal(command, 'show');
    assert.equal(ref, sha + ':scripts/ci/affected-apps.extra-edges.json');
    return '{"shared/":["apps/chat"]}';
  }, sha);
  assert.deepEqual(edges['shared/'], ['apps/chat']);
});

test('only one applied confirmation succeeds and no report is retried', async () => {
  assert.throws(() => requireClaim({ ok: false, code: 'STOPPED' }), /STOPPED/u);
  assert.throws(() => requireClaim({ ok: true, value: { claimed: [] } }));
  const payload = { app: 'chat', dispatchId: 'id', runId: 123 };
  for (const kind of ['confirm', 'fail', 'missing']) {
    for (const reply of [
      { ok: false },
      { ok: true, value: { applied: false } },
      { ok: true, value: { applied: true } },
    ]) {
      const calls = [];
      const coordinator = {
        confirm: async () => {
          calls.push('confirm');
          return reply;
        },
        fail: async () => {
          calls.push('fail');
          return reply;
        },
      };
      const report = reportDispatch(
        coordinator,
        [payload],
        [{ kind, payload }]
      );
      if (kind === 'confirm' && reply.value?.applied) await report;
      else await assert.rejects(report);
      assert.deepEqual(calls, [kind === 'confirm' ? 'confirm' : 'fail']);
    }
  }
});

test('a timed-out claim requires reconciliation before retry', () => {
  const queued = {
    sha,
    enqueuedAt: 10,
    attempts: 1,
    lastError: 'CONFIRM_WINDOW_EXPIRED',
  };
  const rows = [{ app: 'chat', queued }];
  assert.throws(() => assertNoFailure(rows));
  const key = `chat:${sha}:retry:10:1`;
  assertNoFailure(rows, key);
  queued.attempts++;
  assert.throws(() => assertNoFailure(rows, key));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { reportDispatch, requireClaim } from './main-follow-tagger.mjs';
import {
  assertNoFailure,
  candidateEdges,
  longestWaiting,
  matchesPlan,
  operationalHold,
  readMigrationMarker,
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
  for (const app of ['chat', 'inventory', 'marketing']) {
    const sharedWorkflow = CATALOG_BY_APP[app].workflow;
    const policy = checkAutomaticPublicationHold(app, { sharedWorkflow });
    assert.equal(policy.held, false, policy.reason);
  }
  for (const app of ['forms', 'nova', 'workspace']) {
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

test('a missing production marker is read three times', async () => {
  const read = async (answers) => {
    const waits = [];
    const found = await readMigrationMarker(
      {},
      async () => answers.shift(),
      async (ms) => {
        waits.push(ms);
      }
    ).catch((error) => error.message);
    return [found, waits.length];
  };
  assert.deepEqual(await read([null, null, base]), [base, 2]);
  const [message, waits] = await read([null, null, null, base]);
  assert.match(message, /no production migration marker/u);
  assert.equal(waits, 2);
});

test('only new migration files count as waiting for production', async () => {
  const marker = async () => base;
  const now = Date.parse('2026-12-31T12:00:00Z');
  const hoursAgo = (hours) => String(now / 1000 - hours * 3600);
  const tree = (all, notAdded, log) => (args) => {
    if (args[0] === 'merge-base') return base + '\n';
    if (args[0] === 'log') {
      assert.ok(args.includes(base + '..' + sha));
      return typeof log === 'string' ? log : log[args.at(-1)];
    }
    return (args.includes('--diff-filter=a') ? notAdded : all).join('\0');
  };
  const held = (all, notAdded, log = hoursAgo(1) + '\n') =>
    verifyMigrations(sha, tree(all, notAdded, log), marker, now, {
      'new.sql': 'Database owner',
    }).then(
      () => assert.fail('must hold'),
      (error) => error
    );
  const pending = async (...args) =>
    (await held(...args)).pendingMigrations ?? false;
  assert.equal(await pending(['new.sql'], []), true);
  assert.equal(await pending(['new.sql', 'old.sql'], ['old.sql']), false);
  assert.equal(await pending(['old.sql'], ['old.sql']), false);

  // The oldest one counts, and an unreadable age is not a reason to wait.
  assert.equal(await pending(['new.sql'], [], hoursAgo(23)), true);
  for (const log of [hoursAgo(24), '', 'x']) {
    const error = await held(['new.sql'], [], log);
    assert.equal(error.pendingMigrations, false, log);
    assert.match(error.message, /new\.sql .*The limit is 24 hours/u);
  }
  // Each migration is named with its age and its holder.
  const two = await held(['m/new.sql', 'm/other.sql'], [], {
    'm/new.sql': hoursAgo(3),
    'm/other.sql': hoursAgo(30),
  });
  assert.equal(two.pendingMigrations, false);
  assert.match(
    two.message,
    /: new\.sql \(on main for 3 h, held by Database owner\); other\.sql \(on main for 30 h, no holder recorded\)\. The limit/u
  );
});

test('production ahead of the newest green commit waits, but not forever', async () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const check = (hours, mergeBase = sha) =>
    verifyMigrations(
      sha,
      (args) => {
        if (args[0] === 'merge-base') {
          assert.deepEqual(args.slice(1), [base, sha]);
          return mergeBase + '\n';
        }
        if (args[0] === 'log') {
          assert.ok(args.includes(sha + '..' + base));
          assert.ok(!args.includes('--diff-filter=A'));
          return String(now / 1000 - hours * 3600);
        }
        // From production to the green commit the new file looks removed.
        return 'm/new.sql\0';
      },
      async () => base,
      now
    ).then(
      () => assert.fail('must hold'),
      (error) => error
    );
  const early = await check(23);
  assert.equal(early.pendingMigrations, true);
  assert.match(
    early.message,
    /production is ahead of the newest green commit a{40}: new\.sql \(on main for 23 h\)$/u
  );
  const late = await check(24);
  assert.equal(late.pendingMigrations, false);
  assert.match(late.message, /The limit is 24 hours/u);
  // On split histories a missing file is a removed migration.
  const split = await check(1, 'c'.repeat(40));
  assert.equal(split.pendingMigrations, undefined);
});

test('the app that is furthest behind goes first and a held failure goes last', () => {
  const failed = {
    lastOutcome: {
      outcome: 'failed',
      reason: 'FAILED_BEFORE_WRITE',
      runId: 8,
      sha: base,
      finishedAt: 44,
    },
    preWriteFailure: {
      sha: base,
      runId: 8,
      driverRunId: '7',
      count: 1,
      at: 44,
    },
    lastPublisherFailureAt: 44,
  };
  const rows = [
    { app: 'roadmap', liveSha: '1' },
    { app: 'lms', liveSha: '9', ...failed },
    { app: 'chat', liveSha: '7' },
    { app: 'teach', liveSha: '3' },
  ];
  const git = ([command, flag, range]) => {
    assert.deepEqual([command, flag], ['rev-list', '--count']);
    assert.ok(range.endsWith('..' + sha));
    return range.split('..')[0] + '\n';
  };
  const order = (list) => longestWaiting(list, sha, git).map(({ app }) => app);
  assert.deepEqual(order(rows), ['chat', 'teach', 'roadmap', 'lms']);
  assert.equal(rows[0].app, 'roadmap');
  assert.deepEqual(order([]), []);
  assert.throws(
    () => longestWaiting(rows, sha, () => 'unknown'),
    /Unreadable distance/u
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

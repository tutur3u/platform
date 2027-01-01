import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import {
  claimSelected,
  failureMessage,
  reportDispatch,
  requireClaim,
} from './main-follow-tagger.mjs';
import {
  assertNoFailure,
  candidateEdges,
  ENROLLED,
  lateApps,
  longestWaiting,
  matchesPlan,
  operationalHold,
  readMigrationMarker,
  readTrain,
  releaseLimit,
  releaseRounds,
  touchesApp,
  trainCandidates,
  unsettledFailure,
  verifyMigrations,
} from './main-follow-hourly.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';
import {
  buildCatalogDispatch,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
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
    { MAIN_FOLLOW_APP: 'tasks' },
    { MAIN_FOLLOW_LEFT_OUT: 'chat,unknown' },
    { MAIN_FOLLOW_APP: 'web' },
  ])
    assert.throws(() => readTrain({ ...env, ...patch }));
  assert.deepEqual(
    readTrain({ ...env, GITHUB_EVENT_NAME: 'schedule', MAIN_FOLLOW_APP: '' }),
    { app: '', leftOut: [], limit: null }
  );
});

test('a limit releases one commit to the named apps only', () => {
  const [limit, before, after, later] = ['1', '2', '3', '4'].map((digit) =>
    digit.repeat(40)
  );
  // The second and later commits contain the limit; `before` does not.
  const git = ([command, ...shas]) => {
    assert.equal(command, 'merge-base');
    assert.equal(shas[0], limit);
    return (shas[1] === before ? before : limit) + '\n';
  };
  const states = [
    { app: 'admin', liveSha: before },
    { app: 'roadmap', liveSha: after },
    { app: 'marketing', liveSha: before },
  ];
  const plan = (value, rows = states) =>
    releaseRounds(rows, releaseLimit(value), git).map((round) => [
      round.states.map(({ app }) => app),
      [before, limit, later].map((commit) => round.allows(commit)),
    ]);
  const any = [true, true, true];
  const older = [true, false, false];
  assert.deepEqual(plan(''), [[['admin', 'roadmap', 'marketing'], any]]);
  assert.deepEqual(plan(`${limit}: roadmap, marketing `), [
    [['marketing'], any],
    [['admin'], older],
    [['roadmap'], any],
  ]);
  // Without a name every app stays before the commit.
  assert.deepEqual(plan(limit + ':'), [
    [['admin', 'roadmap', 'marketing'], older],
  ]);
  for (const bad of [
    'roadmap',
    limit,
    'main:roadmap',
    limit + ':a',
    limit + '::',
  ])
    assert.throws(() => releaseLimit(bad));
  // An unknown commit fails the run instead of releasing everything.
  assert.throws(() =>
    releaseRounds(states, releaseLimit(limit + ':roadmap'), () => {
      throw new Error('unknown commit');
    })
  );
});

test('a failed release says whether the live version has to be checked', () => {
  assert.match(
    failureMessage('chat', 'started'),
    /Check the live version of chat now, it may have changed/u
  );
  for (const result of ['paused', 'retried']) {
    const message = failureMessage('chat', result);
    assert.match(message, /before it changed anything/u);
    assert.equal(/paused/u.test(message), result === 'paused');
  }
  assert.throws(() => failureMessage('chat', true));
});

test('a claim for another app is given back and nothing is published', async () => {
  const claimed = (app) => ({
    app,
    sha,
    dispatchId: `${app}:${sha}:1:aabbccddeeff`,
    observedCurrentSha: base,
    stopRevision: 0,
  });
  const failed = [];
  const coordinator = (app) => ({
    claim: async (request) => {
      assert.deepEqual(request, { maxCount: 1, app: 'chat' });
      return { ok: true, value: { claimed: [claimed(app)] } };
    },
    fail: async (report) => failed.push(report),
  });
  assert.equal(
    (await claimSelected(coordinator('chat'), 'chat'))[0].app,
    'chat'
  );
  assert.deepEqual(failed, []);
  await assert.rejects(
    claimSelected(coordinator('admin'), 'chat'),
    /Claimed another app: admin/u
  );
  assert.equal(failed.length, 1);
  assert.equal(failed[0].dispatchId, claimed('admin').dispatchId);
  assert.equal(failed[0].reason, 'CLAIMED_ANOTHER_APP');
  await assert.rejects(claimSelected(coordinator('chat'), ''), /No selected/u);
});

test('an app that is left out is neither planned nor written', () => {
  const item = { app: 'chat', sha, observedCurrentSha: base };
  const manual = { ...env, MAIN_FOLLOW_LEFT_OUT: ' calendar, chat ,' };
  assert.equal(matchesPlan(item, manual), false);
  const hourly = readTrain({
    ...manual,
    GITHUB_EVENT_NAME: 'schedule',
    MAIN_FOLLOW_APP: '',
  });
  for (const app of ['calendar', 'chat'])
    assert.match(operationalHold(hourly, app), /^left out/u);
  assert.equal(operationalHold(hourly, 'inventory'), null);
  assert.equal(
    matchesPlan(item, { ...env, MAIN_FOLLOW_LEFT_OUT: 'calendar' }),
    true
  );
});

test('the standalone tagger refuses missing and unknown steps before setup', () => {
  for (const args of [
    [],
    ['--step=all'],
    ['--step=typo'],
    ['--step=claim', '--step=write'],
  ]) {
    const result = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, 'main-follow-tagger.mjs'), ...args],
      { env: {}, encoding: 'utf8', timeout: 10000 }
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected one explicit tagger step/u);
  }
});

test('only strict ancestors pass both planning and writing for unnamed apps', () => {
  const limited = { ...env, MAIN_FOLLOW_LIMIT: base + ':' };
  for (const [candidate, mergeBase, allowed] of [
    [sha, sha, true],
    [base, base, false],
    [sha, base, false],
    [sha, 'c'.repeat(40), false],
  ]) {
    const git = (args) => {
      assert.deepEqual(args, ['merge-base', base, candidate]);
      return mergeBase;
    };
    const item = { app: 'chat', sha: candidate, observedCurrentSha: base };
    const [round] = releaseRounds([item], readTrain(limited).limit, git);
    assert.equal(round.allows(candidate), allowed);
    assert.equal(
      matchesPlan(
        item,
        { ...limited, MAIN_FOLLOW_NEWEST_GREEN_SHA: candidate },
        git
      ),
      allowed
    );
  }
});

test('dispatch enforces the commit limit for scheduled and manual runs', () => {
  const item = { app: 'chat', sha, observedCurrentSha: base };
  for (const scope of [
    env,
    { ...env, GITHUB_EVENT_NAME: 'schedule', MAIN_FOLLOW_APP: '' },
  ]) {
    const limited = { ...scope, MAIN_FOLLOW_LIMIT: base + ':' };
    assert.equal(
      matchesPlan(item, limited, () => base),
      false
    );
    assert.equal(
      matchesPlan(item, limited, () => sha),
      true
    );
    assert.ok(
      matchesPlan(item, { ...limited, MAIN_FOLLOW_LIMIT: base + ':chat' })
    );
    assert.throws(
      () =>
        matchesPlan(item, limited, () => {
          throw new Error('unknown commit');
        }),
      /unknown commit/u
    );
  }
});

test('manual serving apps require the requested app and live baseline', () => {
  for (const app of ['admin', 'contacts', 'track', 'learn']) {
    const manual = { ...env, MAIN_FOLLOW_APP: app, MAIN_FOLLOW_SELECTED: app };
    const train = readTrain(manual);
    assert.equal(operationalHold(train, app), null);
    assert.equal(operationalHold({ app: '' }, app), null);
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
  for (const app of ['tasks', 'mastermind', 'web', 'cron-control']) {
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

test('an enrolled app is free, or its record waits for approved changes', () => {
  // The change that lets an app join removes its record and its name here.
  const waiting = [
    'admin',
    'calendar',
    'cms',
    'learn',
    'mail',
    'storefront',
    'workspace',
  ];
  for (const app of ENROLLED) {
    const { workflow: sharedWorkflow } = CATALOG_BY_APP[app];
    const policy = checkAutomaticPublicationHold(app, { sharedWorkflow });
    assert.equal(
      policy.held,
      waiting.includes(app),
      `${app}: ${policy.reason}`
    );
    if (policy.held)
      assert.match(policy.reason, /changes since its live commit/u);
  }
  for (const app of ['pay', 'tasks', 'mastermind', 'cron-control']) {
    const { workflow: sharedWorkflow } = CATALOG_BY_APP[app];
    const policy = checkAutomaticPublicationHold(app, { sharedWorkflow });
    assert.equal(policy.held, true, app);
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

test('a failed or cancelled release stays open until a later one succeeds', () => {
  for (const outcome of ['failed', 'cancelled'])
    assert.throws(
      () => assertNoFailure([{ app: 'lms', lastOutcome: { outcome } }]),
      /lms/u
    );
  assertNoFailure([{ lastOutcome: { outcome: 'succeeded' } }]);

  const failed = {
    app: 'lms',
    queued: { sha, lastError: 'ENV_DEPLOY_FAILED', enqueuedAt: 1, attempts: 0 },
    deterministicFailureCount: 1,
    lastOutcome: {
      outcome: 'failed',
      reason: 'ENV_DEPLOY_FAILED',
      sha,
      finishedAt: 2,
    },
  };
  assert.match(unsettledFailure(failed), /lms:.*:failed:2$/u);
  assert.match(unsettledFailure({ ...failed, queued: null }), /failed:2$/u);
  // A release that succeeds clears the queue and the count.
  const released = { ...failed, queued: null, deterministicFailureCount: 0 };
  assert.equal(unsettledFailure(released), null);
  assert.match(
    unsettledFailure({ ...released, exhaustedSha: sha }),
    /exhausted publisher/u
  );
  const before = {
    ...released,
    lastOutcome: { ...failed.lastOutcome, reason: 'FAILED_BEFORE_WRITE' },
  };
  assert.equal(unsettledFailure(before), null);
  assert.match(
    unsettledFailure({ ...before, preWriteFailure: { sha } }),
    /failed:2$/u
  );
  assert.match(
    unsettledFailure({
      ...released,
      lastOutcome: { ...failed.lastOutcome, reason: 'IN_FLIGHT_TIMEOUT' },
    }),
    /failed:2$/u
  );
});

test('an app that misses a change for two days is named whatever holds it', () => {
  const now = 1_800_000_000_000;
  const cutoff = 'c'.repeat(40);
  const git = (args) => {
    if (args[0] === 'rev-list') {
      assert.ok(args.includes('--before=' + (now / 1000 - 48 * 3600)));
      return cutoff + '\n';
    }
    if (args[0] === 'merge-base') return args[1] === base ? base : cutoff;
    if (args[0] === 'show') return '{}';
    if (args[0] === 'diff') return 'apps/chat/a.ts\0';
    return args[1] === 'HEAD' ? cutoff : '';
  };
  const states = [
    { app: 'chat', liveSha: base, held: true },
    { app: 'inventory', liveSha: base },
    // Already newer than the commit of two days ago.
    { app: 'tools', liveSha: sha },
  ];
  assert.deepEqual(lateApps({ states, sha, git, rootDir: ROOT, now }), [
    'chat',
  ]);
  assert.deepEqual(
    lateApps({ states, sha, git: () => '', rootDir: ROOT, now }),
    []
  );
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

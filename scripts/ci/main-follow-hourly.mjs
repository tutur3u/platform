import assert from 'node:assert/strict';
import { loadGraph } from './affected-apps.mjs';
import { findLastSuccessfulDeploymentSha } from './github-deployment-markers.ts';
import { isolated } from './main-follow-failure.mjs';
import { repeatReadAsync } from './main-follow-interlock.mjs';
import { runExecuted } from './release-relevant-ci.mjs';

export function executedGate(workflow, payload) {
  if (!Array.isArray(payload?.jobs)) return false;
  if (workflow === 'security-checks.yaml') {
    return payload.jobs.some(
      (job) => job.name === 'Secret scan' && job.conclusion === 'success'
    );
  }
  if (
    workflow === 'turbo-unit-tests.yaml' &&
    !payload.jobs.some(
      (job) =>
        job.name === 'Run tests and collect coverage' &&
        job.status === 'completed' &&
        job.conclusion === 'success'
    )
  )
    return false;
  return runExecuted(workflow, payload);
}

const SHA = /^[a-f0-9]{40}$/u;
const migrations = 'apps/database/supabase/migrations';

// Enrollment is an upper bound. Publication exemptions and the coordinator
// can independently hold any of these targets.
export const ENROLLED = Object.freeze([
  'roadmap',
  'lms',
  'teach',
  'nova',
  'tools',
  'docs-app',
  'slides',
  'sheets',
  'chat',
  'cms',
  'forms',
  'inventory',
  'workspace',
  'marketing',
  'shortener',
  'storefront',
]);

// An explicit app request does not widen the scheduled release set.
const manualApps = new Set([
  ...ENROLLED,
  'admin',
  'contacts',
  'track',
  'learn',
]);

export function readTrain(env) {
  assert.equal(env.MAIN_FOLLOW_DRIVER, 'enabled');
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  assert.ok(manual || env.GITHUB_EVENT_NAME === 'schedule');
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  const app = env.MAIN_FOLLOW_APP || '';
  assert.ok(manual ? manualApps.has(app) : !app);
  return { app };
}

export function operationalHold(train, app) {
  if (train.app && train.app !== app) return 'outside manual scope';
  const enabled = train.app ? manualApps.has(app) : ENROLLED.includes(app);
  return enabled ? null : 'not enrolled';
}

// Operators acknowledge one specific incident only after reconciling the
// publisher run and live version. Later failures always get a different key.
export function assertNoFailure(states, resolved = '') {
  const acknowledgments = new Set(resolved.split(','));
  for (const { app, lastOutcome, queued, exhaustedSha } of states) {
    if (exhaustedSha != null) {
      throw new Error(
        'Reconcile exhausted publisher before release: ' +
          app +
          ' ' +
          exhaustedSha
      );
    }
    const incidents = [];
    if (['failed', 'cancelled'].includes(lastOutcome?.outcome)) {
      incidents.push([
        app,
        lastOutcome.sha,
        lastOutcome.outcome,
        lastOutcome.finishedAt,
      ]);
    }
    if (queued?.lastError) {
      incidents.push([
        app,
        queued.sha,
        'retry',
        queued.enqueuedAt,
        queued.attempts,
      ]);
    }
    for (const incident of incidents) {
      const key = incident.join(':');
      if (!acknowledgments.has(key))
        throw new Error('Resolve failed release ' + key);
    }
  }
}

export function candidateEdges(git, sha) {
  assert.match(sha, SHA);
  const edges = JSON.parse(
    git(['show', sha + ':scripts/ci/affected-apps.extra-edges.json'])
  );
  assert.ok(edges && typeof edges === 'object' && !Array.isArray(edges));
  for (const deps of Object.values(edges)) {
    assert.ok(
      Array.isArray(deps) && deps.every((dir) => typeof dir === 'string')
    );
  }
  return edges;
}

export function checkedApps(response) {
  const state = response.body;
  if (
    !response.ok ||
    state?.meta?.stopped !== false ||
    !Array.isArray(state.apps) ||
    !Number.isSafeInteger(state.readyCount) ||
    state.readyCount < 0
  ) {
    throw new Error('Missing, unreadable or stopped coordinator state');
  }
  return state.apps;
}

// New migrations may wait this long for their production run. After that the
// driver fails, because it releases nothing while they wait.
export const MIGRATION_WAIT_HOURS = 24;

// Migrations that wait on purpose, so the driver can say who to ask. An entry
// names the holder and does not extend the wait:
//   '20270101000000_example.sql': 'Database owner',
export const HELD_MIGRATIONS = Object.freeze({});

// The marker reader answers a failed read with null, like a missing marker.
export async function readMigrationMarker(
  options,
  read = findLastSuccessfulDeploymentSha,
  sleep = undefined
) {
  return repeatReadAsync(async () => {
    const found = await read(options);
    assert.match(found ?? '', SHA, 'Held: no production migration marker');
    return found;
  }, sleep);
}

// Compare complete trees, including edited, renamed and removed migrations.
// Only the deployment marker is admissible, never a build or an env override.
export async function verifyMigrations(
  sha,
  git,
  marker = readMigrationMarker,
  now = Date.now(),
  holders = HELD_MIGRATIONS
) {
  assert.match(sha, SHA);
  const base = await marker({
    workflowName: 'supabase-production.yaml',
    refName: 'production',
    requireExplicitDeployment: true,
  });
  assert.match(base ?? '', SHA, 'Held: no production migration marker');
  const changed = (...filter) =>
    git([
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--name-only',
      '--no-renames',
      ...filter,
      '-z',
      base,
      sha,
      '--',
      migrations,
    ])
      .split('\0')
      .filter(Boolean);
  const paths = changed();
  if (paths.length) {
    // Production can be ahead of the newest green commit while the checks of
    // its own commit still run. That difference ends once they are green.
    const ahead = git(['merge-base', base, sha]).trim() === sha;
    // Otherwise only new files can simply be waiting for their production run.
    // An edited or removed migration needs a person.
    if (!ahead && changed('--diff-filter=a').length)
      throw new Error('Held: migration difference ' + JSON.stringify(paths));
    let late = false;
    const waiting = paths.map((path) => {
      const file = path.split('/').at(-1);
      const landed = git([
        'log',
        '-1',
        '--format=%ct',
        ...(ahead ? [] : ['--diff-filter=A']),
        '--no-renames',
        ahead ? `${sha}..${base}` : `${base}..${sha}`,
        '--',
        path,
      ]).trim();
      const hours = /^[0-9]+$/u.test(landed)
        ? (now - Number(landed) * 1000) / 3_600_000
        : null;
      if (hours === null || hours >= MIGRATION_WAIT_HOURS) late = true;
      const age =
        hours === null
          ? 'age unreadable'
          : `on main for ${Math.floor(hours)} h`;
      if (ahead) return `${file} (${age})`;
      const holder = Object.hasOwn(holders, file)
        ? 'held by ' + holders[file]
        : 'no holder recorded';
      return `${file} (${age}, ${holder})`;
    });
    throw Object.assign(
      new Error(
        (ahead
          ? `Held: migration difference, production is ahead of the newest green commit ${sha}: `
          : 'Held: migration difference, not in production: ') +
          waiting.join('; ') +
          (late
            ? `. The limit is ${MIGRATION_WAIT_HOURS} hours; see "Clear a waiting migration" in main-follow-rollout.mdx`
            : '')
      ),
      { pendingMigrations: !late }
    );
  }
  return base;
}

// Traverse the dependency graph at the candidate, including non-manifest
// workspace edges. Ignore unrelated root changes and unrelated workflows.
export function touchesApp(app, files, graph, extra) {
  const target = 'apps/' + app;
  assert.ok(graph.dependents.has(target), 'Missing app workspace');
  const changed = new Set();
  for (const file of files) {
    const dir = file.split('/').slice(0, 2).join('/');
    if (graph.dependents.has(dir)) changed.add(dir);
    for (const [prefix, dependents] of Object.entries(extra)) {
      if (file.startsWith(prefix)) {
        for (const dependent of dependents) changed.add(dependent);
      }
    }
  }
  for (const dir of changed) {
    for (const next of graph.dependents.get(dir) ?? []) changed.add(next);
  }
  return changed.has(target);
}

export function trainCandidates({ states, sha, git, rootDir, log }) {
  assert.match(sha, SHA);
  const cache = new Map();
  let graph;
  let edges;
  return states.filter(({ app, liveSha, held, blockedByEnv, liveDiverged }) => {
    const skip = (why) => {
      log(`${app}: ${why}`);
      return false;
    };
    if (held || blockedByEnv || liveDiverged) return skip('coordinator hold');
    if (!SHA.test(liveSha ?? '')) return skip('unknown live source');
    if (sha === liveSha) return skip('already current');
    if (!cache.has(liveSha)) {
      const base = git(['merge-base', liveSha, sha]).trim();
      cache.set(
        liveSha,
        base === liveSha
          ? git(['diff', '--name-only', '--no-renames', '-z', liveSha, sha])
              .split('\0')
              .filter(Boolean)
          : null
      );
    }
    const files = cache.get(liveSha);
    if (!files) return skip('candidate does not descend from live');
    graph ??= loadGraph(
      rootDir,
      sha === git(['rev-parse', 'HEAD']).trim() ? undefined : sha
    );
    edges ??= candidateEdges(git, sha);
    return touchesApp(app, files, graph, edges) || skip('unchanged');
  });
}

// One app goes per run, so a fixed order would release the first app again and
// again while shared code keeps changing. The app whose live version is the most
// commits behind goes first; apps with a held failure still go last.
export function longestWaiting(rows, sha, git) {
  if (rows.length < 2) return rows;
  const behind = new Map();
  for (const { app, liveSha } of rows) {
    const count = git(['rev-list', '--count', `${liveSha}..${sha}`]).trim();
    assert.match(count, /^[0-9]+$/u, 'Unreadable distance for ' + app);
    behind.set(app, Number(count));
  }
  return [...rows].sort(
    (a, b) =>
      Number(isolated(a)) - Number(isolated(b)) ||
      behind.get(b.app) - behind.get(a.app)
  );
}

export function matchesPlan(item, env) {
  const train = readTrain(env);
  return (
    !operationalHold(train, item.app) &&
    item.app === env.MAIN_FOLLOW_SELECTED &&
    item.sha === env.MAIN_FOLLOW_NEWEST_GREEN_SHA &&
    SHA.test(item.observedCurrentSha ?? '') &&
    item.observedCurrentSha === env.MAIN_FOLLOW_BASE
  );
}

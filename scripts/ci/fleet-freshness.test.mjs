import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  gateDecision,
  pipelineStates,
  settledPipelines,
  isRed,
  readReceipts,
  render,
  summarize,
  verdict,
} from './fleet-freshness.mjs';
import { PRODUCTION_FLEET } from './production-fleet.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const base = {
  sha: SHA,
  mode: 'publish',
  scope: 'all',
  today: '2026-11-25',
  equivalent: () => false,
  // The gated research mount answers nothing unless a test says otherwise.
  readMount: async () => null,
};
const auto = { class: 'auto', identity: 'https://x/api/build-info' };
const rehearsal = {
  mode: 'rehearse',
  sourceSha: SHA,
  outcome: 'rehearsed',
  version: 'v',
  preimage: { liveBuild: OLD },
};
const special = {
  class: 'special',
  publisher: 'p',
  identity: 'https://y/api/build-info',
  workflow: 'y.yaml',
};

test('auto apps: fresh, stale, failed, rehearsed and out of scope', () => {
  assert.equal(verdict('a', auto, { ...base, live: SHA }).verdict, 'FRESH');
  assert.equal(verdict('a', auto, { ...base, live: OLD }).verdict, 'STALE');
  assert.equal(verdict('a', auto, { ...base, live: null }).verdict, 'UNKNOWN');
  assert.equal(
    verdict('a', auto, {
      ...base,
      live: OLD,
      receipt: { outcome: 'failed', steps: [{ message: 'smoke failed' }] },
    }).verdict,
    'FAILED'
  );
  assert.equal(
    verdict('a', auto, {
      ...base,
      live: OLD,
      mode: 'rehearse',
      receipt: rehearsal,
    }).verdict,
    'REHEARSED'
  );
  assert.equal(
    verdict('a', auto, { ...base, live: OLD, scope: 'b' }).verdict,
    'NOT-IN-SCOPE'
  );
});

const RESEARCH_INFO = 'https://tuturuuu.com/research/api/build-info';
const DORMANT = async () => null;
const mountAnswer =
  (body, status = 200) =>
  async (url) => {
    assert.equal(url, RESEARCH_INFO);
    return { status, body: JSON.stringify(body) };
  };
const researchLive = (commit) =>
  mountAnswer({ appName: 'research', commitHash: commit });

/** The research row of a summary scoped to research. */
async function researchRow({
  receipt,
  planned = false,
  readMount = DORMANT,
  ...options
} = {}) {
  const rows = await summarize(SHA, receipt ? { research: receipt } : {}, {
    ...base,
    scope: 'research',
    readIdentity: async () => SHA,
    readMount,
    planned: new Set(planned ? ['research'] : []),
    ...options,
  });
  return rows.find((row) => row.app === 'research');
}

test('the fleet probes research at its real build-info identity behind its gate', () => {
  assert.deepEqual(PRODUCTION_FLEET.research, {
    class: 'auto',
    worker: 'tuturuuu-research',
    identity: RESEARCH_INFO,
    liveMountGate: '/research',
  });
});

test('a planned gated publish that is uncertain, started or missing is FAILED', async () => {
  for (const readMount of [DORMANT, researchLive(SHA)]) {
    for (const outcome of ['uncertain', 'started']) {
      const row = await researchRow({
        planned: true,
        readMount,
        receipt: { outcome, steps: [] },
      });
      assert.equal(row.verdict, 'FAILED', outcome);
      assert.equal(row.reason, `publication ${outcome}`);
    }
    const missing = await researchRow({ planned: true, readMount });
    assert.equal(missing.verdict, 'FAILED');
    assert.equal(missing.reason, 'planned, but no publication receipt');
  }
  const unbuilt = await researchRow({
    planned: true,
    buildFailures: new Map([['research', 'failure']]),
  });
  assert.equal(unbuilt.verdict, 'FAILED');
  assert.equal(unbuilt.reason, 'sealed build: failure');
});

test('an unplanned research with a dormant mount is HELD, not red', async () => {
  for (const readMount of [
    DORMANT,
    mountAnswer({ appName: 'research', commitHash: SHA }, 404),
    mountAnswer({ appName: 'web', commitHash: SHA }),
    mountAnswer({ commitHash: SHA }),
  ]) {
    const row = await researchRow({ readMount });
    assert.equal(row.verdict, 'HELD');
    assert.equal(
      row.reason,
      'held: research waits for the live /research mount'
    );
    assert.equal(row.live, null);
    assert.equal(isRed(row), false);
  }
});

test('a live research mount gets the ordinary verdicts', async () => {
  assert.equal(
    (await researchRow({ readMount: researchLive(SHA) })).verdict,
    'FRESH'
  );
  const stale = await researchRow({ readMount: researchLive(OLD) });
  assert.equal(stale.verdict, 'STALE');
  assert.equal(stale.live, OLD);
  assert.equal(
    (
      await researchRow({
        planned: true,
        readMount: researchLive(SHA),
        receipt: { outcome: 'published', steps: [] },
      })
    ).verdict,
    'FRESH'
  );
  assert.equal(
    (
      await researchRow({
        planned: true,
        readMount: researchLive(OLD),
        mode: 'rehearse',
        receipt: rehearsal,
      })
    ).verdict,
    'REHEARSED'
  );
});

test('a planned publish whose mount then goes dormant stays red', async () => {
  const row = await researchRow({
    planned: true,
    receipt: { outcome: 'published', steps: [] },
  });
  assert.equal(row.verdict, 'UNKNOWN');
  assert.equal(isRed(row), true);
});

test('non-gated serving apps ignore the planned-receipt rule', async () => {
  const rows = await summarize(
    SHA,
    {},
    {
      ...base,
      planned: new Set(['learn']),
      readIdentity: async (url) => (url.includes('learn') ? OLD : SHA),
    }
  );
  assert.equal(rows.find((row) => row.app === 'learn').verdict, 'STALE');
  assert.equal(
    verdict('a', auto, { ...base, live: null, planned: true }).verdict,
    'UNKNOWN'
  );
});

test('a rehearsal summary checks only the selected Worker and requires a restored rehearsal', async () => {
  const scope = 'learn';
  const summarizeRehearsal = async (receipt, live = OLD) => {
    const rows = await summarize(
      SHA,
      { [scope]: receipt },
      {
        ...base,
        mode: 'rehearse',
        scope,
        readIdentity: (url) => {
          assert.equal(url, PRODUCTION_FLEET[scope].identity);
          return live;
        },
      }
    );
    assert.deepEqual(
      rows.map((row) => row.app),
      [scope]
    );
    return rows[0];
  };
  assert.equal((await summarizeRehearsal(rehearsal)).verdict, 'REHEARSED');
  assert.equal((await summarizeRehearsal(undefined, SHA)).verdict, 'FAILED');
  assert.equal((await summarizeRehearsal(rehearsal, SHA)).verdict, 'FAILED');
  assert.equal(
    (await summarizeRehearsal({ ...rehearsal, sourceSha: OLD })).verdict,
    'FAILED'
  );
  assert.equal(
    (await summarizeRehearsal({ ...rehearsal, mode: 'publish' })).verdict,
    'FAILED'
  );
});

test('special apps use the planner equivalence for older builds', () => {
  assert.equal(verdict('s', special, { ...base, live: OLD }).verdict, 'STALE');
  assert.equal(
    verdict('s', special, { ...base, live: OLD, equivalent: () => true })
      .verdict,
    'FRESH-EQUIVALENT'
  );
  assert.equal(
    verdict('s', { ...special, identity: null }, { ...base, live: null })
      .verdict,
    'UNVERIFIED'
  );
});

test('manual apps turn red after their until date; holds never do', () => {
  const manual = { class: 'manual', slice: 'S1', until: '2026-11-27' };
  assert.equal(verdict('m', manual, { ...base, live: OLD }).verdict, 'MANUAL');
  assert.equal(
    verdict('m', manual, { ...base, live: OLD, today: '2026-11-28' }).verdict,
    'EXPIRED'
  );
  const held = verdict(
    'h',
    { class: 'held', reason: 'r', owner: 'o' },
    { ...base, live: OLD }
  );
  assert.equal(held.verdict, 'HELD');
  assert.match(held.reason, /held by policy/);
  assert.equal(isRed(held), false);
});

test('a whole-fleet summary is red when a serving app is left stale', async () => {
  const rows = await summarize(
    SHA,
    {},
    {
      ...base,
      readIdentity: async (url) => (url.includes('learn') ? OLD : SHA),
    }
  );
  assert.equal(rows.length, Object.keys(PRODUCTION_FLEET).length);
  const learn = rows.find((row) => row.app === 'learn');
  assert.equal(learn.verdict, 'STALE');
  assert.match(render(SHA, rows), /RED: .*learn/);
  assert.equal(rows.find((row) => row.app === 'lettin').verdict, 'HELD');
});

test('an app another app answers for is never fresh', async (t) => {
  // Every app reports the source, but web answers for workspace and learn.
  t.mock.method(globalThis, 'fetch', async (url) => {
    const [, entry] = Object.entries(PRODUCTION_FLEET).find(
      ([, { identity }]) => identity && url.startsWith(`${identity}?`)
    );
    const app = Object.keys(PRODUCTION_FLEET).find(
      (name) => PRODUCTION_FLEET[name] === entry
    );
    const own = entry.worker?.slice('tuturuuu-'.length) ?? app;
    const appName = ['workspace', 'learn'].includes(app) ? 'web' : own;
    return Response.json({ appName, commitHash: SHA });
  });
  const summary = async (scope) => {
    const rows = await summarize(SHA, {}, { ...base, scope });
    return (app) => rows.find((row) => row.app === app);
  };
  const full = await summary('all');
  for (const app of ['workspace', 'learn']) {
    assert.equal(full(app).verdict, 'UNKNOWN', app);
    assert.match(full(app).reason, /^answered by web/, app);
    assert.equal(full(app).live, null, app);
    assert.equal(isRed(full(app)), true, app);
  }
  // Admin's Worker, and so its build-info, is named infrastructure.
  for (const app of ['web', 'admin', 'tools', 'marketing'])
    assert.equal(full(app).verdict, 'FRESH', app);
  const partial = await summary('tools');
  assert.equal(partial('learn').verdict, 'NOT-IN-SCOPE');
  assert.equal(partial('learn').reason, 'answered by web');
  assert.equal(isRed(partial('workspace')), false);
});

test('a single-app summary is red only for its own app', async () => {
  const options = {
    ...base,
    today: '2099-01-01',
    readIdentity: async (url) => (url.includes('learn') ? OLD : SHA),
  };
  const full = await summarize(SHA, {}, options);
  assert.ok(full.some((row) => row.verdict === 'EXPIRED'));
  const partial = await summarize(SHA, {}, { ...options, scope: 'tools' });
  assert.deepEqual(partial.filter(isRed), []);
  const learn = partial.find((row) => row.app === 'learn');
  assert.equal(learn.verdict, 'NOT-IN-SCOPE');
  const expired = partial.find((row) =>
    row.reason.startsWith('EXPIRED in the full round')
  );
  assert.ok(expired);
  await assert.rejects(
    summarize(SHA, {}, { ...options, scope: 'typo' }),
    /Unknown fleet scope: typo/
  );
  const own = await summarize(SHA, {}, { ...options, scope: 'learn' });
  assert.equal(own.find((row) => row.app === 'learn').verdict, 'STALE');
  assert.deepEqual(
    own.filter(isRed).map((row) => row.app),
    ['learn']
  );
});

test('receipts are read from nested artifact folders', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fleet-receipts-'));
  mkdirSync(path.join(dir, 'serving-learn-publication-x'));
  writeFileSync(
    path.join(
      dir,
      'serving-learn-publication-x',
      'learn-serving-publication.json'
    ),
    JSON.stringify({ app: 'learn', outcome: 'published' })
  );
  assert.equal(readReceipts(dir).learn.outcome, 'published');
  assert.deepEqual(readReceipts(path.join(dir, 'missing')), {});
});

test('the gate blocks after an unacknowledged red round', () => {
  assert.deepEqual(gateDecision([], ''), { allowed: true, run: null });
  assert.equal(gateDecision([{ id: 1, summary: 'success' }], '').allowed, true);
  assert.equal(
    gateDecision([{ id: 2, summary: 'failure' }], '').allowed,
    false
  );
  assert.equal(
    gateDecision([{ id: 2, summary: 'failure' }], '2').allowed,
    true
  );
  assert.equal(
    gateDecision([{ id: 2, summary: 'failure' }], '1').allowed,
    false
  );
  // A blocked run without a summary does not hide the red one before it.
  assert.equal(
    gateDecision(
      [
        { id: 3, summary: null },
        { id: 2, summary: 'failure' },
      ],
      ''
    ).allowed,
    false
  );
});

test('a re-run keeps the latest attempt receipt per app', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fleet-attempts-'));
  for (const [attempt, outcome] of [
    [2, 'published'],
    [1, 'failed'],
  ]) {
    const folder = path.join(dir, `serving-nova-publication-x-${attempt}`);
    mkdirSync(folder);
    writeFileSync(
      path.join(folder, 'nova-serving-publication.json'),
      JSON.stringify({
        app: 'nova',
        outcome,
        run: { attempt: String(attempt) },
      })
    );
  }
  assert.equal(readReceipts(dir).nova.outcome, 'published');
});

test('a running special pipeline is pending only while young after a good run', () => {
  const tasks = { ...special, pipeline: 'vercel-production.yaml' };
  const at = (state) =>
    verdict('tasks', tasks, {
      ...base,
      live: OLD,
      running: new Map([['vercel-production.yaml', state]]),
    });
  const pending = at({ ageMinutes: 12, previous: 'success' });
  assert.equal(pending.verdict, 'PENDING');
  assert.equal(isRed(pending), false);
  // Stuck, or the previous production run did not succeed: red.
  assert.equal(isRed(at({ ageMinutes: 90, previous: 'success' })), true);
  assert.equal(isRed(at({ ageMinutes: 12, previous: 'failure' })), true);
  assert.equal(at({ ageMinutes: 12, previous: null }).verdict, 'UNKNOWN');
  // The 45-minute limit is inclusive.
  assert.equal(at({ ageMinutes: 45, previous: 'success' }).verdict, 'PENDING');
  assert.equal(at({ ageMinutes: 46, previous: 'success' }).verdict, 'UNKNOWN');
  assert.equal(
    verdict('tasks', tasks, { ...base, live: OLD }).verdict,
    'STALE'
  );
});

test('restore failures are RED even when the target SHA is serving', () => {
  const row = verdict('a', auto, {
    ...base,
    live: SHA,
    receipt: {
      outcome: 'failed',
      steps: [{ step: 'restore-failed', message: 'restore lost its fence' }],
    },
  });
  assert.equal(row.verdict, 'FAILED');
  assert.equal(isRed(row), true);
  assert.equal(row.reason, 'restore lost its fence');
});

test('coordinator skips are distinct from stale and failed builds are RED', () => {
  const skipped = verdict('a', auto, {
    ...base,
    live: OLD,
    receipt: { outcome: 'coordinator-skipped' },
  });
  assert.equal(skipped.verdict, 'COORDINATOR-SKIPPED');
  assert.equal(isRed(skipped), false);
  const failed = verdict('a', auto, {
    ...base,
    live: OLD,
    buildFailure: 'failure',
  });
  assert.equal(failed.verdict, 'FAILED');
  assert.equal(isRed(failed), true);
});

test('serving the SHA wins over an earlier failed receipt', () => {
  const row = verdict('a', auto, {
    ...base,
    live: SHA,
    receipt: { outcome: 'failed', steps: [{ message: 'smoke failed' }] },
  });
  assert.equal(row.verdict, 'FRESH');
  assert.match(row.reason, /earlier failed attempt/);
});

test('a timed-out or cancelled summary blocks like a failure; skipped passes over', () => {
  for (const summary of ['cancelled', 'timed_out'])
    assert.equal(gateDecision([{ id: 4, summary }], '').allowed, false);
  assert.equal(
    gateDecision(
      [
        { id: 5, summary: 'skipped' },
        { id: 4, summary: 'timed_out' },
      ],
      '4'
    ).allowed,
    true
  );
});

/** Fake Actions API: vercel-production runs for the SHA until `doneAt`. */
function actions({ doneAt = Infinity, previous = 'success' } = {}) {
  let clock = 0;
  const get = async (route) => {
    if (route.startsWith('runs?head_sha='))
      return {
        workflow_runs: [
          {
            path: '.github/workflows/vercel-production.yaml',
            status: clock >= doneAt ? 'completed' : 'in_progress',
            run_started_at: new Date(0).toISOString(),
          },
          { path: '.github/workflows/other.yaml', status: 'in_progress' },
        ],
      };
    if (route.startsWith('workflows/vercel-production.yaml/runs'))
      return { workflow_runs: [{ conclusion: previous }] };
    throw new Error(`unexpected ${route}`);
  };
  return {
    get,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  };
}

test('pipeline states cover only watched, running pipelines', async () => {
  const { get } = actions();
  const states = await pipelineStates(
    get,
    SHA,
    new Set(['vercel-production.yaml']),
    30 * 60_000
  );
  assert.deepEqual([...states.keys()], ['vercel-production.yaml']);
  assert.equal(states.get('vercel-production.yaml').ageMinutes, 30);
  assert.equal(states.get('vercel-production.yaml').previous, 'success');
});

test('the wait ends when the pipeline finishes, or at the deadline', async () => {
  const watched = new Set(['vercel-production.yaml']);
  const finishing = actions({ doneAt: 3 * 60_000 });
  assert.equal(
    (await settledPipelines(finishing.get, SHA, watched, finishing)).size,
    0
  );
  const stuck = actions();
  const states = await settledPipelines(stuck.get, SHA, watched, {
    ...stuck,
    waitMinutes: 10,
  });
  assert.equal(states.size, 1);
  assert.ok(stuck.now() <= 11 * 60_000);
});

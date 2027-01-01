import { desktopResults } from './desktop-results.mjs';
// Writes `release-schedules.json`, the public file behind Admin's "Scheduled
// releases" view, on the rolling `app-release-status` release:
//   https://github.com/tutur3u/platform/releases/download/app-release-status/release-schedules.json
// It holds whether a workflow is switched on and, for each run, its times, its
// result and whether the steps named in the inventory succeeded. From two
// repository variables it holds whether the web timer releases at all and which
// known apps it leaves out for now; a reason must never be written there. No
// title, branch, commit or person is copied. The script knows one release and one file name and has
// no way to be given another.
//
//   node scripts/release-schedules/status.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'tutur3u/platform';
const API = `https://api.github.com/repos/${REPOSITORY}`;
export const STATUS_TAG = 'app-release-status';
export const STATUS_FILE = 'release-schedules.json';
const RUNS = 50;
/** For so many of the newest runs of a row the steps are read, too. */
export const RUNS_WITH_STEPS = 5;
const HOLD = /^On hold until (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/u;

const inventoryRows = () =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../apps/admin/src/lib/release-schedules/inventory.json',
        import.meta.url
      ),
      'utf8'
    )
  ).rows;

/** The web timer's runs all count, whatever their title. */
const EVERY_RUN = '^';
const DESKTOP = 'desktop-nightly-release.yaml';
const STABLE_ONE_OFF = 'desktop-stable-one-off.yaml';
const STABLE_RELEASE_SIGNER = 'job:Sign and notarize (release)';
const desktopProof = new Map([
  [
    '^Private Canary from ',
    [
      'job:canary-sign',
      'Revalidate the offer and replace only the private feed snapshot',
    ],
  ],
  ['^Release Tuturuuu from ', ['job:Sign and notarize the Mac app']],
]);

/** What has to be read: file -> title patterns, each with its steps. */
export function wanted(rows) {
  const files = new Map();
  const at = (file) => {
    if (!files.has(file)) files.set(file, { runs: false, patterns: new Map() });
    return files.get(file);
  };
  for (const row of rows) {
    if (row.timer) at(row.timer);
    if (!row.workflow) continue;
    const own = at(row.workflow);
    // Web releases are read from the coordinator and the provider, but only
    // the timer's own runs show that it works.
    if (row.lane) {
      if (row.timer) {
        const timer = at(row.timer);
        timer.runs = true;
        timer.patterns.set(EVERY_RUN, {
          steps: [row.step].filter(Boolean),
          hold: false,
        });
      }
      continue;
    }
    own.runs = true;
    if (row.runs)
      own.patterns.set(row.runs, {
        steps: [
          ...new Set(
            [
              row.step,
              row.clockStep,
              ...(row.workflow === DESKTOP
                ? (desktopProof.get(row.runs) ?? [])
                : []),
            ].filter(Boolean)
          ),
        ],
        hold: row.hold,
      });
    for (const { workflow, runs, step } of row.also ?? []) {
      const more = at(workflow);
      more.runs = true;
      more.patterns.set(runs, {
        steps: [
          step,
          workflow === STABLE_ONE_OFF ? STABLE_RELEASE_SIGNER : null,
        ].filter(Boolean),
        hold: false,
      });
    }
  }
  return files;
}

export function outcomeOf(status, conclusion) {
  if (status === 'waiting') return 'waiting';
  if (typeof status !== 'string') return 'unknown';
  if (status !== 'completed') return 'running';
  switch (conclusion) {
    case 'success':
      return 'succeeded';
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'skipped':
      return 'skipped';
    default:
      return 'unknown';
  }
}

const iso = (value) => {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

async function readRuns(get, file, { patterns }, previous) {
  const body = await get(
    `/actions/workflows/${file}/runs?branch=main&per_page=${RUNS}&exclude_pull_requests=true`
  );
  assert.ok(Array.isArray(body?.workflow_runs), `${file}: no list of runs`);
  const tests = [...patterns].map(([pattern, ask]) => ({
    pattern,
    test: new RegExp(pattern, 'u'),
    ...ask,
    left: RUNS_WITH_STEPS,
  }));
  const runs = [];
  for (const run of body.workflow_runs) {
    const created = iso(run.created_at);
    // A run started again keeps its first creation time.
    const at = iso(run.run_started_at) ?? created;
    if (run.head_branch !== 'main' || !at || !Number.isSafeInteger(run.id))
      continue;
    const mine = tests.filter(({ test }) =>
      test.test(String(run.display_title ?? ''))
    );
    const outcome = outcomeOf(run.status, run.conclusion);
    const entry = {
      id: run.id,
      at,
      created: created ?? at,
      outcome,
      scheduled: run.event === 'schedule',
      matches: mine.map(({ pattern }) => pattern),
      // Null: not read. A run that was skipped as a whole has no steps.
      steps: null,
      holdUntil: null,
    };
    const asking = mine.filter(
      (one) => (one.steps.length || one.hold) && one.left > 0
    );
    if (asking.length && outcome !== 'skipped') {
      const names = new Set(asking.flatMap(({ steps }) => steps));
      const jobs = await get(
        `/actions/runs/${run.id}/jobs?filter=latest&per_page=100`
      );
      assert.ok(
        Array.isArray(jobs?.jobs) && jobs.jobs.length === jobs.total_count,
        `${file}: the jobs of a run are incomplete`
      );
      // "job:<name>" stands for a whole job that ended well.
      const done = jobs.jobs
        .flatMap((job) => [
          ...(job.steps ?? []),
          { name: `job:${job.name}`, conclusion: job.conclusion },
        ])
        .filter((step) => step.conclusion === 'success')
        .map((step) => String(step.name));
      entry.steps = [...new Set(done.filter((name) => names.has(name)))];
      if (
        file === STABLE_ONE_OFF &&
        entry.steps.includes(STABLE_RELEASE_SIGNER)
      ) {
        const signer = jobs.jobs.find(
          ({ name, conclusion }) =>
            `job:${name}` === STABLE_RELEASE_SIGNER && conclusion === 'success'
        );
        const signedAt = iso(signer?.completed_at);
        if (signedAt) entry.signedAt = signedAt;
        else
          entry.steps = entry.steps.filter(
            (step) => step !== STABLE_RELEASE_SIGNER
          );
      }
      if (asking.some(({ hold }) => hold))
        entry.holdUntil =
          done.flatMap((name) => iso(HOLD.exec(name)?.[1]) ?? [])[0] ?? null;
      for (const one of asking) one.left -= 1;
    }
    runs.push(entry);
  }
  if (
    file === DESKTOP &&
    [...desktopProof.keys()].some((pattern) => patterns.has(pattern))
  ) {
    const indexed = await desktopResults(get, patterns);
    // Keep only the most recent successful evidence of each kind from a
    // previously validated status. It cannot become a fresh timer arrival.
    const verified = [...indexed];
    for (const [pattern, names] of desktopProof) {
      if (!patterns.has(pattern)) continue;
      for (const name of names) {
        if (indexed.some((run) => run.steps.includes(name))) continue;
        const prior = (previous ?? [])
          .filter(
            (run) =>
              run.outcome === 'succeeded' &&
              run.matches.includes(pattern) &&
              run.steps?.includes(name)
          )
          .sort((a, b) => b.at.localeCompare(a.at))[0];
        if (prior) verified.push({ ...prior, steps: [name] });
      }
    }
    for (const entry of verified) {
      const existing = runs.find((run) => run.id === entry.id);
      if (existing)
        existing.steps = [
          ...new Set([...(existing.steps ?? []), ...entry.steps]),
        ];
      else runs.push(entry);
    }
  }
  if (file === STABLE_ONE_OFF) {
    const latest = [...runs, ...(previous ?? [])]
      .filter(
        (run) =>
          run.signedAt &&
          run.steps?.includes(STABLE_RELEASE_SIGNER) &&
          run.matches.some((pattern) => patterns.has(pattern))
      )
      .sort((a, b) => b.signedAt.localeCompare(a.signedAt))[0];
    if (latest) {
      const existing = runs.find(({ id }) => id === latest.id);
      if (!existing) runs.push(latest);
      else {
        existing.signedAt = latest.signedAt;
        existing.steps = [
          ...new Set([...(existing.steps ?? []), STABLE_RELEASE_SIGNER]),
        ];
      }
    }
  }
  return runs;
}

/**
 * Two repository variables steer the web timer: whether it releases at all,
 * and which apps it leaves out for now. Only known app names are repeated.
 */
export function webTimerOf(env, rows) {
  const known = new Set(rows.flatMap(({ lane }) => lane ?? []));
  const names = [
    ...new Set(
      (env.MAIN_FOLLOW_LEFT_OUT ?? '').split(',').map((name) => name.trim())
    ),
  ].filter(Boolean);
  return {
    enabled: env.MAIN_FOLLOW_DRIVER === 'enabled',
    // Null: a name nobody knows. The web timer stops over it as well.
    leftOut: names.every((name) => known.has(name)) ? names.sort() : null,
  };
}

/** Everything or nothing: half a file would look like switched-off releases. */
export async function readStatus({ get, rows, now, env = {}, previous }) {
  const states = new Map();
  for (let page = 1, seen = 0; ; page++) {
    const body = await get(`/actions/workflows?per_page=100&page=${page}`);
    assert.ok(Array.isArray(body?.workflows), 'no list of workflows');
    for (const { path, state } of body.workflows)
      states.set(String(path).replace(/^\.github\/workflows\//u, ''), state);
    seen += body.workflows.length;
    if (seen >= body.total_count) break;
    assert.ok(body.workflows.length && page < 10, 'the list is incomplete');
  }
  const workflows = {};
  for (const [file, ask] of [...wanted(rows)].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const state = states.get(file);
    assert.match(String(state), /^[a-z_]{1,40}$/u, `${file} is not listed`);
    workflows[file] = {
      state,
      // So that a reader with a newer inventory knows what was not looked for.
      patterns: [...ask.patterns.keys()],
      runs: ask.runs
        ? await readRuns(get, file, ask, previous?.workflows[file]?.runs)
        : null,
    };
  }
  return {
    schema: 1,
    writtenAt: now().toISOString(),
    webTimer: webTimerOf(env, rows),
    ...(rows.some(({ id }) => id === 'desktop-canary-macos') && {
      canaryScheduleEnabled:
        env.CANARY_SCHEDULE_ENABLED === 'true' &&
        env.CANARY_CLOCK_ENABLED?.toLowerCase() !== 'true',
    }),
    workflows,
  };
}

const OUTCOMES = [
  'succeeded',
  'failed',
  'cancelled',
  'skipped',
  'running',
  'waiting',
  'unknown',
];
const sameKeys = (value, keys) =>
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), 'other fields');
const inList = (values, list) =>
  assert.ok(
    Array.isArray(values) && values.every((value) => list.includes(value)),
    'a value outside the fixed list'
  );

/** Checked right before writing: only known workflows, fields and words. */
export function assertPublic(document, rows) {
  const time = (value) => assert.equal(iso(value), value, 'no plain time');
  const asked = wanted(rows);
  const hasCanarySchedule = Object.hasOwn(document, 'canaryScheduleEnabled');
  sameKeys(document, [
    'schema',
    'writtenAt',
    'webTimer',
    'workflows',
    ...(hasCanarySchedule ? ['canaryScheduleEnabled'] : []),
  ]);
  if (hasCanarySchedule)
    assert.equal(typeof document.canaryScheduleEnabled, 'boolean');
  assert.equal(document.schema, 1);
  time(document.writtenAt);
  sameKeys(document.webTimer, ['enabled', 'leftOut']);
  assert.equal(typeof document.webTimer.enabled, 'boolean');
  if (document.webTimer.leftOut !== null)
    inList(
      document.webTimer.leftOut,
      rows.flatMap(({ lane }) => lane ?? [])
    );
  sameKeys(document.workflows, asked.keys());
  for (const [file, value] of Object.entries(document.workflows)) {
    const ask = asked.get(file);
    const patterns = [...ask.patterns.keys()];
    const steps = [...ask.patterns.values()].flatMap((one) => one.steps);
    sameKeys(value, ['state', 'patterns', 'runs']);
    assert.match(value.state, /^[a-z_]{1,40}$/u);
    assert.deepEqual(value.patterns, patterns);
    assert.equal(value.runs !== null, ask.runs, 'runs nobody asked for');
    for (const run of value.runs ?? []) {
      sameKeys(run, [
        'id',
        'at',
        'created',
        'outcome',
        'scheduled',
        'matches',
        'steps',
        'holdUntil',
        ...(Object.hasOwn(run, 'signedAt') ? ['signedAt'] : []),
      ]);
      assert.ok(Number.isSafeInteger(run.id));
      time(run.at);
      time(run.created);
      if (Object.hasOwn(run, 'signedAt')) time(run.signedAt);
      assert.equal(typeof run.scheduled, 'boolean');
      inList([run.outcome], OUTCOMES);
      inList(run.matches, patterns);
      if (run.steps !== null) inList(run.steps, steps);
      if (run.holdUntil !== null) time(run.holdUntil);
    }
  }
}

/**
 * Replaces the one file. The built-in token could write to every release, so
 * the release is found by its fixed tag and checked again before each write.
 * The old file steps aside under another name and comes back if the new one
 * cannot take its place; after a hard stop in between, the next run does that.
 */
export async function publishStatus({ call, document, rows }) {
  const release = await call('GET', `${API}/releases/tags/${STATUS_TAG}`);
  assert.equal(release?.tag_name, STATUS_TAG, 'this is another release');
  assert.equal(release.prerelease, true, 'this is another release');
  assert.ok(Number.isSafeInteger(release.id), 'this is another release');
  assertPublic(document, rows);
  const next = `${STATUS_FILE}.next`;
  const aside = `${STATUS_FILE}.old`;
  const assets = release.assets ?? [];
  const named = (wanted) => assets.find(({ name }) => name === wanted);
  const url = ({ id }) => {
    assert.ok(Number.isSafeInteger(id), 'an asset without a number');
    return `${API}/releases/assets/${id}`;
  };
  const rename = (asset, name) => call('PATCH', url(asset), { name });
  let current = named(STATUS_FILE);
  if (!current && named(aside)) {
    current = named(aside);
    await rename(current, STATUS_FILE);
  } else if (named(aside)) await call('DELETE', url(named(aside)));
  if (named(next)) await call('DELETE', url(named(next)));
  const uploaded = await call(
    'POST',
    `https://uploads.github.com/repos/${REPOSITORY}/releases/${release.id}/assets?name=${next}`,
    document
  );
  assert.equal(uploaded?.state, 'uploaded', 'the upload did not finish');
  try {
    if (current) await rename(current, aside);
    await rename(uploaded, STATUS_FILE);
  } catch (error) {
    // Also after a lost answer: the name may have changed all the same.
    if (current) await rename(current, STATUS_FILE).catch(() => {});
    throw error;
  }
  if (current) await call('DELETE', url(current));
}

/** Only main's own code in this repository may write. */
export function assertTrusted(env) {
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY, 'another repository');
  assert.equal(env.GITHUB_REF, 'refs/heads/main', 'not on main');
  assert.ok(
    ['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME),
    'another event'
  );
  assert.ok(env.GH_TOKEN, 'no token');
}

const caller =
  (token, fetchImpl = fetch) =>
  async (method, url, body) => {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body ? `${JSON.stringify(body)}\n` : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new Error(
        `GitHub ${method} ${new URL(url).pathname} answered ${response.status}`
      );
    return response.status === 204 ? null : response.json();
  };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.deepEqual(process.argv.slice(2), [], 'Takes no arguments');
  assertTrusted(process.env);
  const call = caller(process.env.GH_TOKEN);
  const rows = inventoryRows();
  let previous;
  try {
    const response = await fetch(
      `https://github.com/${REPOSITORY}/releases/download/${STATUS_TAG}/${STATUS_FILE}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    if (response.ok) {
      const candidate = await response.json();
      assertPublic(candidate, rows);
      previous = candidate;
    }
  } catch (error) {
    console.warn(
      'Previous release schedule status is unavailable',
      error.message
    );
  }
  const document = await readStatus({
    get: (path) => call('GET', `${API}${path}`),
    rows,
    now: () => new Date(),
    env: process.env,
    previous,
  });
  await publishStatus({ call, document, rows });
  console.log(`Wrote ${STATUS_FILE} at ${document.writtenAt}.`);
}

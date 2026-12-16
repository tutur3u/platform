// Release-tip selector: the newest main SHA each app can release from.
//
// Main CI coalesces first-attempt pushes (a newer push replaces a pending
// run), so most main SHAs never get a Test verdict. A release pinned to such a
// SHA fails admission. This selector walks main newest-first and returns, per
// app, the newest SHA whose four release gates (Security Checks, TypeScript
// Type Check, Oxc Check, Test) passed in their current attempt at that exact
// SHA and which the publishers' own admission check (`requireAppReleaseCi`)
// accepts. It reuses the admission code, so a selected SHA is one the
// publisher's plan step admits. It only reads GitHub; it never dispatches.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  latestRun,
  requireAppReleaseCi,
  succeeded,
} from './independent-release-ci.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import {
  computePerAppAffectedPlan,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;
const APP = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export const RELEASE_GATE_WORKFLOWS = Object.freeze([
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
]);
// Test is red or unfinished on most SHAs, so it is read first; with
// `stopAtRed`, the remaining gates are not read once one is red.
const GATE_READ_ORDER = Object.freeze([
  'turbo-unit-tests.yaml',
  'oxc-check.yaml',
  'type-check.yaml',
  'security-checks.yaml',
]);
export const DEFAULT_MAX_CANDIDATES = 30;

/**
 * Each release gate's verdict at `sha`: the newest run and attempt of a main
 * push for that SHA, green only when that attempt completed successfully. A
 * cancelled or failed current attempt is not green, even if an older run or
 * attempt passed.
 */
export function gateVerdicts(sha, gh, { stopAtRed = false } = {}) {
  assert.match(sha ?? '', SHA, 'Gate verdicts need a full SHA');
  const verdicts = {};
  for (const workflow of GATE_READ_ORDER) {
    const run = latestRun(
      gh([
        'api',
        `repos/${REPOSITORY}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=100`,
      ]),
      sha
    );
    verdicts[workflow] = {
      green: succeeded(run),
      runId: run?.id ?? null,
      attempt: run?.run_attempt ?? null,
      state: run ? run.conclusion || run.status : 'missing',
    };
    if (stopAtRed && !verdicts[workflow].green) break;
  }
  return Object.fromEntries(
    RELEASE_GATE_WORKFLOWS.map((workflow) => [
      workflow,
      verdicts[workflow] ?? { green: false, state: 'unread' },
    ])
  );
}

/**
 * Apps whose release is due at `headSha`. Apps the main-follow classifier
 * admits are due when its per-app plan selects them; any other app is due
 * unless its live SHA is already `headSha`. Fails open: a classifier error
 * makes every app due.
 */
export function affectedApps({
  apps,
  headSha,
  appStates,
  affectedPlan,
  classified = MAIN_FOLLOW_ADMITTED_APPS,
}) {
  try {
    const plan = affectedPlan({ headSha, appStates });
    assert.ok(Array.isArray(plan), 'Affected plan must be a list');
    const due = new Set(plan);
    const covered = new Set(classified);
    const states = new Map(appStates.map((state) => [state.app, state]));
    return apps.filter((app) => {
      if (covered.has(app)) return due.has(app);
      const state = states.get(app);
      return state?.dirty === true || state?.liveSha !== headSha;
    });
  } catch {
    return [...apps];
  }
}

/**
 * Per app, the newest candidate SHA (candidates are newest first) whose four
 * gates are green at that exact SHA and which `admits(app, sha)` accepts.
 * Stops after `maxCandidates` SHAs, and for an app at its live SHA
 * (`liveShas[app]`): that SHA and anything older would be a no-op or a
 * downgrade. Apps without such a SHA report the newest reason they were
 * refused.
 */
export function selectReleaseTips({
  candidates,
  apps,
  gh,
  admits,
  maxCandidates = DEFAULT_MAX_CANDIDATES,
  liveShas = {},
}) {
  assert.ok(Array.isArray(candidates), 'Candidates must be a list');
  assert.ok(
    Number.isInteger(maxCandidates) && maxCandidates >= 0,
    'maxCandidates must be a non-negative integer'
  );
  for (const sha of candidates) assert.match(sha, SHA, 'Invalid candidate');
  for (const app of apps) assert.match(app, APP, `Invalid app: ${app}`);
  const tips = Object.fromEntries(
    apps.map((app) => [app, { sha: null, reason: 'no green candidate' }])
  );
  const refused = new Set();
  const pending = new Set(apps);
  for (const sha of candidates.slice(0, maxCandidates)) {
    for (const app of [...pending]) {
      if (liveShas[app] !== sha) continue;
      if (!refused.has(app))
        tips[app] = {
          sha: null,
          reason: 'live SHA reached; nothing newer is releasable',
        };
      pending.delete(app);
    }
    if (!pending.size) break;
    const gates = gateVerdicts(sha, gh, { stopAtRed: true });
    const red = RELEASE_GATE_WORKFLOWS.filter((wf) => !gates[wf].green);
    if (red.length) continue;
    for (const app of [...pending]) {
      try {
        admits(app, sha);
        tips[app] = { sha, gates };
        pending.delete(app);
      } catch (error) {
        if (refused.has(app)) continue;
        refused.add(app);
        tips[app] = {
          sha: null,
          reason: `${sha.slice(0, 12)}: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
  }
  return tips;
}

/** Newest-first main history SHAs from GitHub (all parents, as listed). */
export function mainCandidates(gh, count = DEFAULT_MAX_CANDIDATES) {
  const commits = gh([
    'api',
    `repos/${REPOSITORY}/commits?sha=main&per_page=${Math.min(count, 100)}`,
  ]);
  assert.ok(Array.isArray(commits), 'Invalid commits response');
  return commits.map(({ sha }) => sha).filter((sha) => SHA.test(sha));
}

/** Admission as the publishers run it: `requireAppReleaseCi` for `apps/<app>`. */
export const publisherAdmits = (gh, git) => (app, sha) =>
  requireAppReleaseCi({
    appDir: `apps/${app}`,
    source: sha,
    gh,
    ...(git ? { git } : {}),
  });

function parseArgs(argv) {
  const options = { apps: null, live: [], max: DEFAULT_MAX_CANDIDATES };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;
      assert.ok(index < argv.length, `${arg} needs a value`);
      return argv[index];
    };
    if (arg === '--app') options.apps = value().split(',').filter(Boolean);
    else if (arg === '--live') {
      const [app, sha] = value().split('=');
      assert.match(app ?? '', APP, `Invalid --live app: ${app}`);
      assert.match(sha ?? '', SHA, `Invalid --live SHA for ${app}`);
      options.live.push({ app, liveSha: sha, dirty: false });
    } else if (arg === '--max') {
      options.max = Number(value());
      assert.ok(
        Number.isInteger(options.max) && options.max > 0 && options.max <= 100,
        '--max must be 1-100'
      );
    } else assert.fail(`Unknown argument: ${arg}`);
  }
  return options;
}

/**
 * One read per distinct request for the life of the run: every app's
 * admission rereads the same gate runs and jobs.
 */
export function memoizeGh(gh) {
  const cache = new Map();
  return (args) => {
    const key = JSON.stringify(args);
    if (!cache.has(key)) cache.set(key, gh(args));
    return cache.get(key);
  };
}

const cliGh = (args) =>
  JSON.parse(
    execFileSync('gh', args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 20_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  );

export function main(argv = process.argv.slice(2), uncachedGh = cliGh) {
  const options = parseArgs(argv);
  const gh = memoizeGh(uncachedGh);
  const apps = options.apps ?? Object.keys(CATALOG_BY_APP);
  for (const app of apps) {
    assert.ok(Object.hasOwn(CATALOG_BY_APP, app), `Not a catalog app: ${app}`);
  }
  const candidates = mainCandidates(gh, options.max);
  const due = affectedApps({
    apps,
    headSha: candidates[0],
    appStates: options.live,
    affectedPlan: computePerAppAffectedPlan,
  });
  const tips = selectReleaseTips({
    candidates,
    apps: due,
    gh,
    admits: publisherAdmits(gh),
    maxCandidates: options.max,
    liveShas: Object.fromEntries(
      options.live.map(({ app, liveSha }) => [app, liveSha])
    ),
  });
  const result = {
    head: candidates[0] ?? null,
    notDue: apps.filter((app) => !due.includes(app)),
    tips: Object.fromEntries(
      Object.entries(tips).map(([app, tip]) => [
        app,
        tip.sha
          ? { sha: tip.sha, workflow: CATALOG_BY_APP[app].workflow }
          : { sha: null, reason: tip.reason },
      ])
    ),
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

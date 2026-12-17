// Release tip keeper: drives one main SHA at a time to a complete set of
// release-gate verdicts.
//
// Main Fast Checks coalesces its first main-push attempt, Test's three main
// lanes replace a lane's pending run when a newer push takes that lane, and an
// operator or queue cleanup can still cancel a per-SHA Oxc Check run, so some
// SHAs miss a verdict a release needs. When one of those gate runs is cancelled,
// this keeper picks one candidate SHA and reruns that SHA's cancelled gate runs.
// A rerun is attempt 2, which runs in its own per-SHA group and is never
// coalesced or cancelled, and release admission reads the newest attempt.
//
// Stateless: the candidate is any SHA with an attempt-2+ gate run in flight
// (one the keeper or an operator started); a cancellation at another SHA
// finishes that candidate's cancelled gates instead of starting a second one,
// and with several in flight the keeper starts nothing.
// With none in flight, the SHA of the cancelled run becomes the candidate when
// it is on main and no rerun started within the cooldown. The keeper's only write is `gh run rerun <id>`; it never
// cancels or dispatches, never reruns a gate that already passed at the
// candidate, never reruns CodeQL, and ignores attempt-2+ completions, so its
// own reruns cannot loop. Each decision, including one that fails part-way, is
// one `release-tip-keeper` JSON log line.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;

/** Coalesced gates whose cancellation wakes the keeper. */
export const COALESCED_GATES = Object.freeze([
  'turbo-unit-tests.yaml',
  'main-fast-checks.yaml',
  'oxc-check.yaml',
]);
/** Gates the keeper may rerun at the candidate. CodeQL is never rerun. */
export const RERUN_GATES = Object.freeze([
  ...COALESCED_GATES,
  'type-check.yaml',
  'security-checks.yaml',
]);

const mainPush = (run) =>
  run?.event === 'push' &&
  run.head_branch === 'main' &&
  run.repository?.full_name === REPOSITORY &&
  run.head_repository?.full_name === REPOSITORY;

const gateOf = (run) => {
  const match = /^\.github\/workflows\/([^/]+)$/u.exec(run?.path ?? '');
  return match && RERUN_GATES.includes(match[1]) ? match[1] : null;
};

/** Why this completion cannot wake the keeper, or null when it can. */
export function ignoreReason(run) {
  if (!mainPush(run)) return 'not a main push run of this repository';
  if (!COALESCED_GATES.includes(gateOf(run))) return 'not a coalesced gate';
  if (run.run_attempt !== 1) return 'not a first attempt';
  if (run.status !== 'completed' || run.conclusion !== 'cancelled')
    return 'not cancelled';
  if (!SHA.test(run.head_sha ?? '')) return 'invalid head SHA';
  return null;
}

const runsFor = (gh, workflow, query) => {
  const payload = gh([
    'api',
    `repos/${REPOSITORY}/actions/workflows/${workflow}/runs?branch=main&event=push&${query}per_page=100`,
  ]);
  assert.ok(Array.isArray(payload?.workflow_runs), 'Invalid runs response');
  return payload.workflow_runs.filter(mainPush);
};

/**
 * Minutes after a rerun starts before the keeper starts another candidate.
 * A candidate whose only cancelled gates are the fast ones finishes in a few
 * minutes; the cooldown keeps such candidates to a handful an hour.
 */
export const COOLDOWN_MINUTES = 10;

/**
 * Rerun state from the newest main-push runs of each gate (one read per gate;
 * GitHub lists each run at its latest attempt): SHAs with an attempt-2+ run
 * that has not completed, and whether any attempt-2+ run started within the
 * cooldown. A start time that does not parse counts as recent.
 */
export function rerunState(gh, now) {
  const inFlight = new Set();
  let cooling = false;
  for (const workflow of RERUN_GATES) {
    for (const run of runsFor(gh, workflow, '')) {
      if (!(run.run_attempt >= 2)) continue;
      if (run.status !== 'completed' && SHA.test(run.head_sha ?? '')) {
        inFlight.add(run.head_sha);
      }
      const started = Date.parse(run.run_started_at ?? '');
      if (
        !Number.isFinite(started) ||
        now - started < COOLDOWN_MINUTES * 60_000
      ) {
        cooling = true;
      }
    }
  }
  return { inFlight: [...inFlight].sort(), cooling };
}

/** Whether `sha` is main's tip or an ancestor of it. */
export function onMain(gh, sha) {
  const { status } = gh([
    'api',
    `repos/${REPOSITORY}/compare/refs/heads/main...${sha}`,
  ]);
  return status === 'identical' || status === 'behind';
}

/**
 * Gate runs at `sha` to rerun: per gate, the newest run when its current
 * attempt is a cancelled first attempt and no run of that gate at `sha`
 * passed. A gate with a failure, a later attempt or a run still going keeps
 * its verdict.
 */
export function rerunsAt(gh, sha) {
  const reruns = [];
  for (const workflow of RERUN_GATES) {
    const runs = runsFor(gh, workflow, `head_sha=${sha}&`).filter(
      (run) => run.head_sha === sha
    );
    if (runs.some((run) => run.conclusion === 'success')) continue;
    const newest = [...runs].sort(
      (a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt
    )[0];
    if (
      newest?.run_attempt === 1 &&
      newest.status === 'completed' &&
      newest.conclusion === 'cancelled' &&
      RUN_ID.test(String(newest.id))
    ) {
      reruns.push({ workflow, runId: newest.id });
    }
  }
  return reruns;
}

/**
 * The keeper's decision for one completed run: which runs to rerun, and why.
 */
export function decide(run, gh, now = Date.now()) {
  const ignored = ignoreReason(run);
  if (ignored) return { action: 'ignore', reason: ignored, reruns: [] };
  const sha = run.head_sha;
  const { inFlight, cooling } = rerunState(gh, now);
  if (inFlight.length > 1) {
    return {
      action: 'skip',
      candidate: inFlight,
      sha,
      reason: 'several candidates are in flight',
      reruns: [],
    };
  }
  if (inFlight.length === 1 && !inFlight.includes(sha)) {
    // Finish the candidate already in flight (an operator's manual rerun
    // included) rather than start a second one at this SHA.
    const [candidate] = inFlight;
    if (!onMain(gh, candidate)) {
      return {
        action: 'skip',
        candidate,
        sha,
        reason: 'the candidate in flight is not on main',
        reruns: [],
      };
    }
    const reruns = rerunsAt(gh, candidate);
    return {
      action: reruns.length ? 'rerun' : 'skip',
      candidate,
      sha,
      reason: reruns.length
        ? 'finish the candidate in flight'
        : 'another candidate is in flight',
      reruns,
    };
  }
  if (!inFlight.length && cooling) {
    return {
      action: 'skip',
      sha,
      reason: 'a rerun started within the cooldown',
      reruns: [],
    };
  }
  // The trust step proved this too; the script does not rely on it.
  if (!onMain(gh, sha)) {
    return { action: 'skip', sha, reason: 'not on main', reruns: [] };
  }
  const reruns = rerunsAt(gh, sha);
  return {
    action: reruns.length ? 'rerun' : 'skip',
    candidate: sha,
    sha,
    reason: inFlight.length
      ? 'candidate in flight'
      : reruns.length
        ? 'new candidate'
        : 'nothing to rerun',
    reruns,
  };
}

/** A GitHub read: `gh api <path>`, a GET with no flags. */
export function assertRead(args) {
  assert.ok(
    Array.isArray(args) &&
      args.length === 2 &&
      args[0] === 'api' &&
      typeof args[1] === 'string' &&
      !args[1].startsWith('-'),
    `GitHub reads are plain GETs: ${JSON.stringify(args)}`
  );
}

/** The keeper's only GitHub write: a whole-run rerun of one run. */
export function rerunCommand(runId) {
  assert.match(String(runId), RUN_ID, 'Invalid run id');
  return ['run', 'rerun', String(runId), '--repo', REPOSITORY];
}

export function main({
  eventPath = process.env.GITHUB_EVENT_PATH,
  exec = execFileSync,
  log = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  const gh = (args) => {
    assertRead(args);
    return JSON.parse(
      exec('gh', args, {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 10_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    );
  };
  const rerun = (runId) =>
    exec('gh', rerunCommand(runId), {
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: 10_000,
    });
  const event = JSON.parse(readFileSync(eventPath, 'utf8'));
  const run = event.workflow_run;
  let decision = { action: 'error', reason: 'decision failed', reruns: [] };
  const done = [];
  try {
    decision = decide(run, gh);
    for (const { workflow, runId } of decision.reruns) {
      rerun(runId);
      done.push(`${workflow}#${runId}`);
    }
  } catch (error) {
    decision = { ...decision, error: String(error?.message ?? error) };
    throw error;
  } finally {
    // One line per decision, including one that failed part-way.
    log(
      `release-tip-keeper ${JSON.stringify({
        action: decision.action,
        trigger: run?.id ?? null,
        sha: decision.sha ?? run?.head_sha ?? null,
        candidate: decision.candidate ?? null,
        rerun: done,
        reason: decision.reason,
        ...(decision.error ? { error: decision.error } : {}),
      })}`
    );
  }
  return decision;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

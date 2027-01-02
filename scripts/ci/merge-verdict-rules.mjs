// Decides the "Merge verdict" commit status from the workflow runs of one
// commit. Pure: no network, no clock except the one passed in.
import { doorText } from './main-door-rules.mjs';

export const CONTEXT = 'Merge verdict';
export const READY_LABEL = 'ready-for-ci';
export const SECURITY_REVIEW = 'Security review';

// Labels and drafts restart Cheap PR Checks with only its metadata jobs. Such
// a run never creates this job and proves nothing about the commit.
export const FULL_PR_CHECKS = 'Cheap PR Checks';
export const PR_CHECKS = 'pr-checks.yaml';

// Workflows that must have a real green run. Every other workflow that ran for
// the commit counts too, but may be absent or skipped when it does not apply.
export const REQUIRED = Object.freeze({
  pull_request: Object.freeze([
    PR_CHECKS,
    'security-checks.yaml',
    'turbo-unit-tests.yaml',
    'type-check.yaml',
  ]),
  merge_group: Object.freeze([
    'required-account-mfa-contract.yaml',
    'security-checks.yaml',
    'turbo-unit-tests.yaml',
    'type-check.yaml',
  ]),
});

const PASSED = new Set(['SUCCESS', 'NEUTRAL']);
export function verdict(state, text) {
  const points = [...text];
  return {
    state,
    description:
      points.length > 140 ? `${points.slice(0, 139).join('')}…` : text,
  };
}
export const unreadable = () =>
  verdict('PENDING', 'Waiting: the checks of this commit could not be read');

// passed, failed, running, or absent when nothing but skipped runs exist.
function workflowResult(runs) {
  const newestFirst = [...runs].sort((a, b) => b.number - a.number);
  let running = false;
  for (const [index, run] of newestFirst.entries()) {
    if (run.status !== 'COMPLETED') {
      running = true;
      continue;
    }
    // A fork's run that nobody admitted never started.
    if (['SKIPPED', 'ACTION_REQUIRED'].includes(run.conclusion)) continue;
    if (run.conclusion === 'CANCELLED') {
      // A newer run replaces a cancelled one. Without one, it must run again.
      if (index === 0) running = true;
      continue;
    }
    if (running) return 'running';
    return PASSED.has(run.conclusion) ? 'passed' : 'failed';
  }
  return running ? 'running' : 'absent';
}

/**
 * `runs`: { file, name, event, number, suite, status, conclusion } for one
 * commit. `fullPrChecks`: check suite ID to whether it holds FULL_PR_CHECKS.
 */
export function evaluateRuns(event, runs, fullPrChecks = new Map()) {
  const groups = new Map();
  for (const run of runs) {
    if (run.event !== event) continue;
    // A cancelled run never names its jobs, so it stays and must run again.
    if (
      event === 'pull_request' &&
      run.file === PR_CHECKS &&
      run.status === 'COMPLETED' &&
      run.conclusion !== 'CANCELLED' &&
      fullPrChecks.get(run.suite) !== true
    )
      continue;
    const group = groups.get(run.file) ?? { name: run.name, runs: [] };
    group.runs.push(run);
    groups.set(run.file, group);
  }
  const failed = [];
  const running = [];
  for (const [file, group] of groups) {
    const result = workflowResult(group.runs);
    if (result === 'failed') failed.push(group.name);
    else if (
      result === 'running' ||
      (result === 'absent' && REQUIRED[event].includes(file))
    )
      running.push(group.name);
  }
  for (const file of REQUIRED[event])
    if (!groups.has(file)) running.push(file.replace(/\.ya?ml$/u, ''));
  if (failed.length > 0)
    return verdict('FAILURE', `Failed: ${failed.sort().join(', ')}`);
  if (running.length > 0)
    return verdict('PENDING', `Waiting for: ${running.sort().join(', ')}`);
  return verdict('SUCCESS', 'Every check that applies has passed');
}

/**
 * The runs that belong to this pull request: of its own branch (a fork's runs
 * name none), and not from before its base changed. A base change starts no
 * run, so older results describe another diff.
 */
export const ownRuns = (pull, runs) =>
  runs.filter(
    (run) =>
      run.branch === (pull.fork ? null : pull.branch) &&
      Date.parse(run.createdAt) >= (pull.baseChangedAt ?? 0)
  );

export const isReady = (pull) =>
  !pull.draft && pull.labels.includes(READY_LABEL);

export function evaluatePullRequest(pull, runs, fullPrChecks) {
  if (pull.shared)
    return verdict(
      'PENDING',
      'Waiting: another pull request has the same commit. Push a new one'
    );
  if (pull.draft) return verdict('PENDING', 'Waiting: this is a draft');
  if (!isReady(pull))
    return verdict(
      'PENDING',
      `Waiting: full checks start with the ${READY_LABEL} label`
    );
  return evaluateRuns('pull_request', ownRuns(pull, runs), fullPrChecks);
}

/**
 * The "Security review" check of a pull request whose runs are all green.
 * `check` is the newest one on its commit, or null. main's own sweep posts it,
 * but none for the only configured reviewer, who reviews outside GitHub.
 * For any other author `sensitive` tells from the changed files whether a
 * missing one is still to come.
 */
export function evaluateSecurityReview({ check, sensitive }) {
  const waiting = verdict('PENDING', `Waiting for: ${SECURITY_REVIEW}`);
  if (!check) return sensitive ? waiting : null;
  if (check.status !== 'completed') return waiting;
  if (['success', 'neutral'].includes(check.conclusion)) return null;
  if (check.conclusion === 'action_required') return waiting;
  return verdict('FAILURE', `Failed: ${SECURITY_REVIEW}`);
}

/**
 * One status per commit, and only one pull request can speak for it. Forks may
 * copy a commit, so they never speak for one of this repository's branches.
 */
export function pullsByCommit(pulls) {
  const groups = new Map();
  for (const pull of pulls)
    groups.set(pull.oid, [...(groups.get(pull.oid) ?? []), pull]);
  const chosen = new Map();
  for (const [oid, group] of groups) {
    const own = group.filter((pull) => !pull.fork);
    const [pull, ...others] = own.length > 0 ? own : group;
    chosen.set(oid, {
      ...pull,
      shared: pull.shared || others.length > 0,
    });
  }
  return chosen;
}

/** An entry lands only while its pull request is green too. */
export function evaluateQueueEntry(runs, pullVerdict, door) {
  const result = evaluateRuns('merge_group', runs);
  if (result.state === 'FAILURE') return result;
  if (pullVerdict?.state !== 'SUCCESS')
    return verdict(
      pullVerdict?.state === 'FAILURE' ? 'FAILURE' : 'PENDING',
      `Pull request: ${pullVerdict?.description ?? 'no verdict yet'}`
    );
  if (result.state === 'SUCCESS' && door)
    return verdict('PENDING', doorText(door));
  return result;
}

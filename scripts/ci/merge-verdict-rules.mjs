// Decides the "Merge verdict" commit status from the workflow runs of one
// commit. Pure: no network, no clock except the one passed in.
export const CONTEXT = 'Merge verdict';
export const DOOR_CONTEXT = 'Main door';
export const DOOR_REF = 'refs/main-door/closed';
export const READY_LABEL = 'ready-for-ci';
export const MAX_DOOR_MINUTES = 45;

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
const verdict = (state, text) => {
  const points = [...text];
  return {
    state,
    description:
      points.length > 140 ? `${points.slice(0, 139).join('')}…` : text,
  };
};

// passed, failed, running, or absent when nothing but skipped runs exist.
function workflowResult(runs) {
  const newestFirst = [...runs].sort((a, b) => b.number - a.number);
  let running = false;
  for (const [index, run] of newestFirst.entries()) {
    if (run.status !== 'COMPLETED') {
      running = true;
      continue;
    }
    if (run.conclusion === 'SKIPPED') continue;
    if (run.conclusion === 'CANCELLED') {
      // A newer run replaces a cancelled one. Without one, it must run again.
      if (index === 0) running = true;
      continue;
    }
    if (run.conclusion === 'ACTION_REQUIRED') return 'running';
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
    if (
      event === 'pull_request' &&
      run.file === PR_CHECKS &&
      run.status === 'COMPLETED' &&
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

export function evaluatePullRequest(pull, runs, fullPrChecks) {
  if (pull.draft) return verdict('PENDING', 'Waiting: this is a draft');
  if (!pull.labels.includes(READY_LABEL))
    return verdict(
      'PENDING',
      `Waiting: full checks start with the ${READY_LABEL} label`
    );
  return evaluateRuns('pull_request', runs, fullPrChecks);
}

/**
 * A red check on the pull request's own head also stops its queue entry. A
 * running one does not: the entry was green when it joined.
 */
export function evaluateQueueEntry(runs, pullVerdict, door) {
  if (pullVerdict?.state === 'FAILURE')
    return verdict('FAILURE', `Pull request: ${pullVerdict.description}`);
  const result = evaluateRuns('merge_group', runs);
  if (result.state === 'SUCCESS' && door)
    return verdict('PENDING', `Main is closed until ${door.until}`);
  return result;
}

/**
 * The door that is closed at `now`, or null. An end later than the limit, or a
 * marker that cannot be read, never keeps main closed.
 */
export function activeDoor(marker, now) {
  if (!marker) return null;
  let content;
  try {
    content = JSON.parse(marker.message);
  } catch {
    return null;
  }
  const until = Date.parse(content?.until);
  const from = Date.parse(marker.committedDate);
  if (!Number.isFinite(until) || !Number.isFinite(from)) return null;
  const end = Math.min(until, from + MAX_DOOR_MINUTES * 60_000);
  if (now >= end || from > now + 5 * 60_000) return null;
  return {
    oid: marker.oid,
    until: new Date(end).toISOString().replace(/\.\d+Z$/u, 'Z'),
  };
}

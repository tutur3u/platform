// Facts that only GitHub can prove: passing checks, the pull request of the
// approval, and the timer run behind a start.
import {
  attemptName,
  periodOf,
  REQUIRED_WORKFLOWS,
  RUN_ID,
  stopUnless,
  TIMER_FILE,
  vietnamDay,
} from './facts.mjs';
import { attemptsFor } from './history.mjs';

const passed = (item) =>
  item?.status === 'completed' && item.conclusion === 'success';

/** The checks that the rules of main require, by name and app. */
export async function requiredChecks(github) {
  const rules = await github.get('rules/branches/main?per_page=100');
  stopUnless(Array.isArray(rules), 'The rules of main cannot be read.');
  const checks = new Map();
  for (const rule of rules)
    if (rule?.type === 'required_status_checks')
      for (const check of rule.parameters?.required_status_checks ?? [])
        checks.set(`${check.context}\n${check.integration_id}`, check);
  stopUnless(checks.size > 0, 'Main names no required check.');
  return [...checks.values()];
}

/** The first required check that a commit lacks, or null when all passed. */
export async function missingCheck(github, commit, checks) {
  for (const file of REQUIRED_WORKFLOWS) {
    const runs = await github.all(
      `actions/workflows/${file}/runs?head_sha=${commit}&branch=main&event=push`,
      'workflow_runs'
    );
    const [newest] = runs
      .filter(
        (run) =>
          run.head_sha === commit &&
          run.head_branch === 'main' &&
          run.event === 'push'
      )
      .sort((a, b) => b.run_number - a.run_number);
    if (!passed(newest)) return file;
  }
  for (const { context, integration_id: app } of checks) {
    const runs = (
      await github.all(
        `commits/${commit}/check-runs?filter=latest&check_name=${encodeURIComponent(context)}`,
        'check_runs'
      )
    ).filter(
      (check) =>
        check.name === context &&
        check.head_sha === commit &&
        (app == null || check.app?.id === app) &&
        // The same name exists as a skipped job in runs that do not decide it.
        check.conclusion !== 'skipped'
    );
    if (!runs.length || !runs.every(passed)) return context;
  }
  return null;
}

/** The change that set the approval came from one merged pull request. */
export async function requireApprovalPull(github, change) {
  const pulls = await github.get(`commits/${change}/pulls?per_page=100`);
  stopUnless(Array.isArray(pulls), 'The approval has no readable origin.');
  const merged = pulls.filter(
    (pull) =>
      pull.merged_at &&
      pull.merge_commit_sha === change &&
      pull.base?.ref === 'main'
  );
  stopUnless(
    merged.length === 1,
    'The approval did not come from its own merged pull request.'
  );
}

/**
 * The timer run behind a start. The number is only a claim, so everything is
 * read from GitHub: file, schedule, main, first attempt, today, still running,
 * and its record for this platform and commit. Returns when it was recorded.
 */
export async function requireTimerRun(
  github,
  { timerRun, platform, source, now, repositoryId }
) {
  stopUnless(RUN_ID.test(timerRun ?? ''), 'The timer run number is invalid.');
  const run = await github.get(`actions/runs/${timerRun}`);
  const facts = [
    [String(run?.id) === timerRun, 'exists'],
    [run?.path === TIMER_FILE, 'is a run of the timer'],
    [run?.event === 'schedule', 'was started by its schedule'],
    [run?.head_branch === 'main', 'ran on main'],
    [
      run?.repository?.id === repositoryId &&
        run?.head_repository?.id === repositoryId,
      'belongs to this repository',
    ],
    [run?.run_attempt === 1, 'is a first attempt'],
    [run?.status === 'in_progress', 'is still running'],
    [
      Number.isFinite(Date.parse(run?.created_at)) &&
        vietnamDay(Date.parse(run.created_at)) === vietnamDay(now),
      'is from today',
    ],
  ];
  for (const [holds, fact] of facts)
    stopUnless(holds, `It is not proven that timer run ${timerRun} ${fact}.`);

  const attempts = await attemptsFor(github, platform, repositoryId);
  const [newest] = attempts;
  const period = newest && periodOf(newest.time);
  stopUnless(
    newest && String(newest.run) === timerRun,
    'The timer run does not hold the newest record for this platform.'
  );
  stopUnless(
    attempts.filter(({ time }) => time >= period.start).length === 1,
    'The period of the timer run holds more than one record.'
  );
  const record = github.readArtifact(timerRun, attemptName(platform));
  for (const [holds, fact] of [
    [record?.platform === platform, 'platform'],
    [record?.source === source, 'commit'],
    [record?.period === period.name, 'period'],
    [String(record?.run) === timerRun, 'run'],
  ])
    stopUnless(holds, `The timer recorded another ${fact}.`);
  return newest.time;
}

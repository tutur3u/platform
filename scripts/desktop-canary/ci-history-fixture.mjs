import { historyPath, workflow } from './ci-history.mjs';
import { greenFixture } from './green-fixture.mjs';

export const tip = 'a'.repeat(40);
export const base = 'b'.repeat(40);
const side = 'c'.repeat(40);
export const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_RUN_ID: '44',
  GITHUB_SHA: tip,
  GITHUB_EVENT_NAME: 'schedule',
};
export const run = (id, time, changes = {}) => ({
  id,
  created_at: '2026-12-29T' + time + 'Z',
  workflow_id: 7,
  run_attempt: 1,
  event: 'schedule',
  path: '.github/workflows/' + workflow,
  head_branch: 'main',
  head_sha: tip,
  status: 'completed',
  conclusion: 'success',
  ...changes,
});
export const tick = run(44, '09:43:00', {
  status: 'in_progress',
  conclusion: null,
});
export const now = Date.parse('2026-12-29T09:44:00Z');
export const previous = run(43, '08:13:00');
export const job = (record, name, conclusion, steps = []) => ({
  run_id: record.id,
  head_sha: record.head_sha,
  run_attempt: 1,
  name,
  status: 'completed',
  conclusion,
  steps,
});
export const step = (name, conclusion = 'success') => ({ name, conclusion });
export const recorded = (record, decision) =>
  job(record, 'canary-admission', 'success', [
    step('Canary admission ' + decision),
  ]);
export const result = (items, key) => ({
  total_count: items.length,
  [key]: items,
});

export function reader({
  current = tick,
  others = [],
  jobs = {},
  checks,
  registerSource = tip,
  registerConclusion = 'success',
  extra = () => undefined,
  change = (_, value) => value,
} = {}) {
  const green = greenFixture(tip, base, side, checks);
  return async (path) => {
    let value = extra(path);
    if (value !== undefined) return value;
    if (
      path.includes('/security-checks.yaml/runs?') &&
      path.includes('status=completed')
    ) {
      const runs = path.includes('event=schedule')
        ? [
            {
              id: 801,
              event: 'schedule',
              path: '.github/workflows/security-checks.yaml',
              status: 'completed',
              head_branch: 'main',
              run_attempt: 1,
              head_sha: registerSource,
              created_at: '2026-12-29T07:30:00Z',
              repository: { full_name: 'tutur3u/platform' },
              head_repository: { full_name: 'tutur3u/platform' },
            },
          ]
        : [];
      return result(runs, 'workflow_runs');
    }
    if (path === 'actions/runs/801/attempts/1/jobs?per_page=100')
      return result(
        [
          {
            ...job(
              { id: 801, head_sha: registerSource },
              'Findings register',
              registerConclusion
            ),
            completed_at: '2026-12-29T08:00:00Z',
          },
        ],
        'jobs'
      );
    if (path === 'branches/main')
      value = { name: 'main', protected: true, commit: { sha: tip } };
    else if (path === 'actions/runs/' + current.id) value = current;
    else if (path.startsWith(historyPath)) {
      const all = [current, ...others];
      const page = Number(
        new URLSearchParams(path.split('?')[1]).get('page') ?? 1
      );
      value = result(all.slice((page - 1) * 100, page * 100), 'workflow_runs');
      value.total_count = all.length;
    } else if (path.startsWith('actions/runs/') && path.split('/')[2] in jobs)
      value = result(jobs[path.split('/')[2]], 'jobs');
    else if (path.startsWith('compare/'))
      value = {
        status: 'ahead',
        behind_by: 0,
        merge_base_commit: { sha: path.slice(8, 48) },
      };
    else value = await green(path);
    return change(path, value);
  };
}

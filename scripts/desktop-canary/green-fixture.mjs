import { checks, execution } from './ci-green.mjs';

export function greenFixture(tip, base, side, change = () => {}) {
  const repo = { full_name: 'tutur3u/platform' };
  const runs = [],
    jobs = new Map();
  for (const [file, names] of checks)
    for (const head_sha of [tip, side, base]) {
      const id = runs.length + 1;
      const run = {
        id,
        head_sha,
        path: '.github/workflows/' + file,
        repository: repo,
        head_repository: repo,
        event: 'push',
        head_branch: 'main',
        status: 'completed',
        conclusion: 'success',
        run_attempt: 1,
      };
      const list = names.map((name) => ({
        name,
        steps: execution.get(name).map((step) => ({
          name: step,
          status: 'completed',
          conclusion: 'success',
        })),
        head_sha,
        run_id: id,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
      }));
      change(run, list);
      runs.push(run);
      jobs.set(id, list);
    }
  return async (path) => {
    if (path.startsWith('commits?'))
      return [
        { sha: tip, parents: [{ sha: base }, { sha: side }] },
        { sha: side, parents: [] },
        { sha: base, parents: [] },
      ];
    if (path.startsWith('actions/workflows/')) {
      const selected = runs.filter((run) =>
        path.includes('/' + run.path.split('/').pop() + '/')
      );
      return { workflow_runs: selected, total_count: selected.length };
    }
    const list = jobs.get(Number(path.split('/')[2]));
    return { jobs: list, total_count: list.length };
  };
}

import { createHash } from 'node:crypto';
import {
  appInputs,
  checks,
  execution,
  scriptInputs,
  workflowInputs,
} from './ci-green.mjs';

/** A file that stands for a listed input; folders get one inside. */
export const fileOf = ([path, type]) =>
  type === 'blob' ? path : path + '/inside';

// A small repository for each commit. `changes` maps a commit to the paths it
// holds differently; null removes a path.
export function inputsFixture(changes = {}) {
  const trees = new Map();
  const hash = (value) => createHash('sha1').update(value).digest('hex');
  const store = (files) => {
    const names = new Set(Object.keys(files).map((path) => path.split('/')[0]));
    const tree = [...names].map((path) => {
      if (path in files)
        return { path, mode: '100644', type: 'blob', sha: hash(files[path]) };
      const inner = Object.entries(files)
        .filter(([file]) => file.startsWith(path + '/'))
        .map(([file, text]) => [file.slice(path.length + 1), text]);
      const sha = store(Object.fromEntries(inner));
      return { path, mode: '040000', type: 'tree', sha };
    });
    const sha = hash(JSON.stringify(tree));
    trees.set(sha, { tree, truncated: false });
    return sha;
  };
  const files = Object.fromEntries(
    [
      ...[...workflowInputs, ...scriptInputs, ...appInputs].map(fileOf),
      '.github/actions/other/action.yml',
      '.github/workflows/other.yaml',
      'apps/desktop/app/src/main/private-update/owner.ts',
      'apps/desktop/app/src/main/update-core/journal.ts',
      'apps/web/page.ts',
      'scripts/ci/other.mjs',
      'scripts/desktop-other/run.mjs',
    ].map((path) => [path, 'first'])
  );
  return async (path) => {
    const id = path.replace('git/trees/', '');
    if (trees.has(id)) return trees.get(id);
    const own = Object.entries({ ...files, ...changes[id] });
    return trees.get(
      store(Object.fromEntries(own.filter(([, text]) => text !== null)))
    );
  };
}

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
  const inputs = inputsFixture();
  return async (path) => {
    if (path.startsWith('git/trees/')) return inputs(path);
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

export function registerFixture(
  path,
  candidate,
  now = Date.now(),
  conclusion = 'success'
) {
  const repository = { full_name: 'tutur3u/platform' };
  const run = {
    id: 801,
    event: 'schedule',
    path: '.github/workflows/security-checks.yaml',
    status: 'completed',
    head_branch: 'main',
    run_attempt: 1,
    head_sha: candidate,
    created_at: new Date(now - 60_000).toISOString(),
    repository,
    head_repository: repository,
  };
  if (
    path.startsWith('actions/workflows/security-checks.yaml/runs?') &&
    !path.includes('event=push')
  ) {
    const runs = path.includes('event=schedule') ? [run] : [];
    return { total_count: runs.length, workflow_runs: runs };
  }
  if (path === 'actions/runs/801/attempts/1/jobs?per_page=100')
    return {
      total_count: 1,
      jobs: [
        {
          name: 'Findings register',
          status: 'completed',
          conclusion,
          head_sha: candidate,
          run_id: run.id,
          run_attempt: 1,
          completed_at: new Date(now - 1000).toISOString(),
        },
      ],
    };
}

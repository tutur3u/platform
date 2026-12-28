import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { executedGate } from './main-follow-hourly.mjs';
import workspaces from './package-release-workspaces.js';

const repo = 'tutur3u/platform';
const dev = 'release-sdk-dev.yaml';
const gates = [
  'security-checks.yaml',
  'type-check.yaml',
  'turbo-unit-tests.yaml',
  'oxc-check.yaml',
];

function github(path, ...args) {
  const result = execFileSync('gh', ['api', `repos/${repo}/${path}`, ...args], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return result.trim() ? JSON.parse(result) : null;
}

export function green(sha, api) {
  if (api('commits/main').sha !== sha) return false;
  return gates.every((workflow) => {
    const { workflow_runs: runs } = api(
      `actions/workflows/${workflow}/runs?event=push&branch=main&head_sha=${sha}&per_page=1`
    );
    const run = runs[0];
    return (
      run?.head_sha === sha &&
      run.status === 'completed' &&
      run.conclusion === 'success' &&
      executedGate(workflow, api(`actions/runs/${run.id}/jobs?per_page=100`))
    );
  });
}

export async function published(name, version, request = fetch) {
  const res = await request(
    `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
    { redirect: 'error', signal: AbortSignal.timeout(15000) }
  );
  const record = await res.json();
  if (
    res.status === 404 &&
    (record === `version not found: ${version}` ||
      record?.error === 'Not found')
  )
    return false;
  if (!res.ok || record.name !== name || record.version !== version) {
    throw new Error(
      `Unexpected registry response for ${name}@${version}: ${res.status}`
    );
  }
  return true;
}

// Dev versions include the publisher run number. Compare the SDK source trees
// with the last successful publication instead of guessing the next number.
export function devChanged(sha, api) {
  const { workflow_runs: runs } = api(
    `actions/workflows/${dev}/runs?branch=main&status=success&per_page=1`
  );
  if (!runs.length) return true;
  const before = runs[0].head_sha;
  assert.match(before, /^[a-f0-9]{40}$/);
  if (before === sha) return false;
  const inputs = (ref) => {
    const tree = (id) => {
      const result = api(`git/trees/${id}`);
      assert.equal(result.truncated, false);
      return result.tree;
    };
    const child = (entries, path) => entries.find((e) => e.path === path).sha;
    const root = tree(api(`git/commits/${ref}`).tree.sha);
    const sdk = child(tree(child(root, 'packages')), 'sdk');
    const ci = tree(child(tree(child(root, 'scripts')), 'ci'));
    return [
      sdk,
      ...ci
        .filter((e) => e.path.startsWith('sdk-dev'))
        .map((e) => [e.path, e.sha]),
    ];
  };
  return JSON.stringify(inputs(before)) !== JSON.stringify(inputs(sha));
}

export async function schedule({
  sha,
  packages,
  dependencies,
  api,
  exists = published,
  summary = (line) => {
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  },
}) {
  const failures = [];
  const visible = new Map();
  const has = (name, version) => {
    const key = `${name}@${version}`;
    if (!visible.has(key)) visible.set(key, exists(name, version));
    return visible.get(key);
  };
  const ready = async (name, entry) => {
    for (const { packageName } of dependencies(entry)) {
      const { version } = packages.get(packageName);
      if (!(await has(packageName, version))) {
        console.log(`${name}: waiting for ${packageName}@${version}`);
        return false;
      }
    }
    return true;
  };
  const enabled = (file) => {
    const { state } = api(`actions/workflows/${file}`);
    if (state === 'active') return true;
    if (!state?.startsWith('disabled_'))
      throw new Error(`Unknown workflow state for ${file}`);
    console.log(`${file}: disabled, skipping`);
    return false;
  };
  const dispatch = (file, label) => {
    const path = `actions/workflows/${file}`;
    const { workflow_runs: runs } = api(
      `${path}/runs?branch=main&per_page=100`
    );
    if (runs.some((r) => r.status !== 'completed')) {
      console.log(`${file}: already active`);
      return;
    }
    // A stable manifest version is immutable within one commit.
    const attempts = runs.filter((run) => run.head_sha === sha);
    if (
      attempts.some(
        (run) => run.conclusion === 'failure' || run.conclusion === 'timed_out'
      ) &&
      attempts.length >= 2
    ) {
      const line = `${label} at ${sha}: automatic retry limit reached (${file})`;
      console.log(line);
      summary(line);
      return;
    }
    if (api('commits/main').sha !== sha) throw new Error('Main moved');
    api(
      `${path}/dispatches`,
      '-f',
      'ref=main',
      '-f',
      `inputs[source_sha]=${sha}`
    );
    console.log(`${file}: dispatched for ${sha}`);
  };

  // Only admit a layer once its dependencies are visible in the registry.
  // Independent packages continue even when a lookup or dispatch fails.
  for (const [name, entry] of packages) {
    try {
      if (!enabled(entry.workflowName) || (await has(name, entry.version)))
        continue;
      if (await ready(name, entry))
        dispatch(entry.workflowName, `${name}@${entry.version}`);
    } catch (error) {
      failures.push(new Error(name, { cause: error }));
    }
  }
  try {
    if (
      enabled(dev) &&
      devChanged(sha, api) &&
      (await ready(dev, packages.get('tuturuuu')))
    ) {
      dispatch(dev, 'tuturuuu@dev');
    }
  } catch (error) {
    failures.push(error);
  }
  if (failures.length)
    throw new AggregateError(failures, 'npm release planning failed');
}

if (import.meta.main) {
  const { GITHUB_SHA: sha, GITHUB_REPOSITORY, GITHUB_REF } = process.env;
  assert.equal(GITHUB_REPOSITORY, repo);
  assert.equal(GITHUB_REF, 'refs/heads/main');
  assert.match(sha, /^[a-f0-9]{40}$/);
  if (green(sha, github)) {
    const repoRoot = process.cwd();
    const packages = workspaces.getPublishableWorkspacePackages(repoRoot);
    assert.equal(
      packages.size,
      workspaces.getReleaseWorkflowFiles(repoRoot).length
    );
    await schedule({
      sha,
      packages,
      dependencies: ({ packageDir }) =>
        workspaces.getWorkspaceDependencies({ repoRoot, packageDir }),
      api: github,
    });
  } else {
    console.log('Waiting for successful checks on current main');
  }
}

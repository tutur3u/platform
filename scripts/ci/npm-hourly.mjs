import assert from 'node:assert/strict';
import { resolve } from 'node:path';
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
  assert.match(sha, /^[a-f0-9]{40}$/);
  return gates.every((workflow) => {
    const { workflow_runs: runs } = api(
      `actions/workflows/${workflow}/runs?event=push&branch=main&head_sha=${sha}&per_page=1`
    );
    assert.ok(Array.isArray(runs));
    const run = runs[0];
    return (
      run?.head_sha === sha &&
      run.status === 'completed' &&
      run.conclusion === 'success' &&
      executedGate(workflow, api(`actions/runs/${run.id}/jobs?per_page=100`))
    );
  });
}

// Walk first parents, never a side branch merged into main. A failed lookup
// aborts selection rather than treating an unknown check as a red one.
export function newestGreen(tip, api, eligible = green, limit = 30) {
  let sha = tip;
  for (let count = 0; sha && count < limit; count++) {
    assert.match(sha, /^[a-f0-9]{40}$/);
    if (eligible(sha, api)) return sha;
    if (count + 1 === limit) break;
    const commit = api('git/commits/' + sha);
    assert.equal(commit.sha, sha);
    sha = commit.parents[0]?.sha;
  }
  return null;
}

// Later pushes can advance main while a release is prepared. Allow well more
// first parents than selection searches, at one lookup each.
const reach = 64;

function requireMainSource(sha, api) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  const tip = api('commits/main').sha;
  assert.match(tip, /^[a-f0-9]{40}$/);
  assert.equal(
    newestGreen(tip, api, (candidate) => candidate === sha, reach),
    sha,
    'Source must remain on the first-parent history of main'
  );
}

// A newer verified commit never displaces the selected one. Later hourly runs
// pick that commit up.
export function verifySource(sha, api, publisher) {
  requireMainSource(sha, api);
  assert.ok(green(sha, api), 'Selected source must still pass release checks');
  if (publisher) {
    assert.ok(
      advances(lastPublished(publisher, api), sha, api),
      'Source must advance the published commit'
    );
  }
}

export function runSource(run) {
  const selected = /^npm source ([a-f0-9]{40})$/.exec(run.display_title);
  const source = selected?.[1] ?? run.head_sha;
  assert.match(source, /^[a-f0-9]{40}$/);
  return source;
}

// A green workflow can have skipped the entire publication job.
export function lastPublished(file, api) {
  assert.match(file, /^release-(?:[a-z0-9-]+-package|sdk-dev)\.yaml$/);
  const job = file === dev ? 'publish' : 'publish-npm';
  for (let page = 1; ; page++) {
    const { workflow_runs: runs, total_count: total } = api(
      `actions/workflows/${file}/runs?branch=main&per_page=100&page=${page}`
    );
    assert.ok(Array.isArray(runs) && Number.isSafeInteger(total));
    for (const run of runs) {
      if (run.status !== 'completed') continue;
      const result = api(`actions/runs/${run.id}/jobs?per_page=100`);
      assert.equal(result.jobs.length, result.total_count);
      const publisher = result.jobs.find((j) => j.name === job);
      if (publisher?.conclusion === 'success') return runSource(run);
      if (publisher && publisher.conclusion !== 'skipped')
        throw new Error(`Reconcile ${file} run ${run.id} before publishing`);
    }
    if ((page - 1) * 100 + runs.length === total) return null;
    assert.equal(runs.length, 100);
  }
}

export function advances(before, sha, api) {
  if (!before) return true;
  if (before === sha) return false;
  const comparison = api(`compare/${before}...${sha}?per_page=1`);
  return (
    comparison.status === 'ahead' &&
    comparison.merge_base_commit?.sha === before &&
    comparison.behind_by === 0 &&
    comparison.ahead_by > 0
  );
}

// A refused publisher counts toward the automatic retry limit, so its check
// repeats a short read fault first. Never wrap a call that changes anything.
const pauses = [2000, 8000];
const sleep = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function steady(read, pause = sleep) {
  const attempt = (args, left) => {
    const again = (error) => {
      if (!left.length) throw error;
      pause(left[0]);
      return attempt(args, left.slice(1));
    };
    try {
      const result = read(...args);
      return result instanceof Promise ? result.catch(again) : result;
    } catch (error) {
      return again(error);
    }
  };
  return (...args) => attempt(args, pauses);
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

// Publishers run this twice: before building, and again right before the
// publish job with the prepared package version.
export async function verifyRelease({
  sha,
  publisher,
  attempt,
  name,
  version,
  api,
  exists = published,
}) {
  assert.ok(publisher);
  if (sha) verifySource(sha, api, publisher);
  else {
    // A repeated run keeps its commit, which main may have left behind.
    assert.equal(attempt, '1', 'Manual release requires a fresh dispatch');
    console.log('Manual release from main');
  }
  if (name) {
    assert.ok(version, 'Missing prepared package version');
    assert.equal(
      await exists(name, version),
      false,
      `${name}@${version} is already on npm`
    );
  }
}

// Dev versions include the publisher run number. Compare the SDK source trees
// with the last successful publication instead of guessing the next number.
export function devChanged(sha, api, previous) {
  const before = previous === undefined ? lastPublished(dev, api) : previous;
  if (!before) return true;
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
  history = lastPublished,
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
    const before = history(file, api);
    if (!advances(before, sha, api)) {
      console.log(`${file}: no newer verified source`);
      return;
    }
    if (file === dev && !devChanged(sha, api, before)) {
      console.log('SDK dev inputs unchanged');
      return;
    }
    const path = `actions/workflows/${file}`;
    const { workflow_runs: runs } = api(
      `${path}/runs?branch=main&per_page=100`
    );
    if (runs.some((r) => r.status !== 'completed')) {
      console.log(`${file}: already active`);
      return;
    }
    // A stable manifest version is immutable within one commit.
    const attempts = runs.filter((run) => runSource(run) === sha);
    if (
      attempts.filter(
        (run) => run.conclusion === 'failure' || run.conclusion === 'timed_out'
      ).length >= 2
    ) {
      const line = `${label} at ${sha}: automatic retry limit reached (${file})`;
      console.log(line);
      summary(line);
      return;
    }
    requireMainSource(sha, api);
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
    if (enabled(dev) && (await ready(dev, packages.get('tuturuuu')))) {
      dispatch(dev, 'tuturuuu@dev');
    }
  } catch (error) {
    failures.push(error);
  }
  if (failures.length)
    throw new AggregateError(failures, 'npm release planning failed');
}

if (import.meta.main) {
  const {
    GITHUB_SHA: tip,
    GITHUB_REPOSITORY,
    GITHUB_REF,
    GITHUB_RUN_ATTEMPT: attempt,
    SOURCE_SHA: sha,
    PUBLISHER: publisher,
    PACKAGE_NAME: name,
    PACKAGE_VERSION: version,
  } = process.env;
  assert.equal(GITHUB_REPOSITORY, repo);
  assert.equal(GITHUB_REF, 'refs/heads/main');
  assert.match(tip, /^[a-f0-9]{40}$/);
  const mode = process.argv[2];
  if (mode === 'verify') {
    await verifyRelease({
      sha,
      publisher,
      attempt,
      name,
      version,
      api: steady(github),
      exists: steady(published),
    });
    appendFileSync(process.env.GITHUB_OUTPUT, 'ready=true\n');
  } else if (mode === 'select') {
    const selected = newestGreen(github('commits/main').sha, github);
    if (selected)
      appendFileSync(process.env.GITHUB_OUTPUT, `sha=${selected}\n`);
    else console.log('Waiting for successful checks on main');
  } else {
    assert.equal(mode, 'dispatch');
    verifySource(sha, github);
    const repoRoot = resolve('npm-source');
    assert.equal(
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
      }).trim(),
      sha
    );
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
  }
}

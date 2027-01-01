// Watches for Type Check results that must not be reused. Main checks every
// workspace afresh, so if a workspace passes and fails with the same strict
// digest, its result does not follow from its inputs and reuse stops.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { strictTasks } = require('./turbo-snapshot');
const {
  api,
  client,
  fromMain,
  readBounded,
  readMember,
} = require('./turbo-snapshot-artifact');

const file = path.join('.turbo', 'watch', 'watch.json');
const limit = 4 * 1024 * 1024;
const names = {
  passed: 'turbo-record-type-check-passed',
  failed: 'turbo-record-type-check-failed',
  good: 'turbo-watch-type-check-good',
  stop: 'turbo-watch-type-check-stop',
};
const runs =
  'https://api.github.com/repos/tutur3u/platform/actions/workflows/type-check.yaml/runs';
const maxAge = 24 * 60 * 60 * 1000;
const parallel = 10;

// What one run on main showed: the digests it offers for reuse, and the digest
// and closure of each workspace that failed. A workspace without a digest is
// never reused, so its failure says nothing about reuse.
function record({ summary, stored, digests }) {
  const passed = Object.values(stored).map(({ digest }) => digest);
  const failed = [];
  const checks = summary.tasks.filter(
    ({ task, command }) => task === 'type-check' && command !== '<NONEXISTENT>'
  );
  if (!checks.length) throw new Error('Incomplete Type Check');
  for (const { directory: workspace, execution } of checks) {
    if (!Number.isInteger(execution?.exitCode))
      throw new Error('No result for ' + workspace);
    const known = digests.get(workspace);
    // Above 128 a signal ended the check, for example for lack of memory. That
    // says nothing about the types.
    if (execution.exitCode !== 0 && execution.exitCode <= 128 && known)
      failed.push({ workspace, digest: known.digest, dirs: [...known.dirs] });
  }
  return { passed, failed };
}

async function json(request, url) {
  const response = await request(url);
  if (!response.ok) throw new Error('GitHub answered ' + response.status);
  return JSON.parse((await readBounded(response, limit)).toString('utf8'));
}

// Every unexpired artifact of this name that a run on main uploaded. An
// incomplete list could hide a stop, so it is an error.
async function inventory(request, name) {
  const found = [];
  for (let page = 1, total = 1; found.length < total; page++) {
    const body = await json(
      request,
      api + '?per_page=100&name=' + name + '&page=' + page
    );
    total = body.total_count;
    if (!Number.isInteger(total) || total > 1000 || !body.artifacts?.length) {
      if (total === 0) break;
      throw new Error('Cannot list ' + name);
    }
    found.push(...body.artifacts);
  }
  return found.filter(fromMain);
}

async function readRecord(request, artifact, unzip) {
  const response = await request(api + '/' + Number(artifact.id) + '/zip');
  if (!response.ok) throw new Error('GitHub answered ' + response.status);
  const zip = await readBounded(response, limit);
  return JSON.parse(readMember(zip, 'watch.json', limit, unzip).toString());
}

// The Git tree of each workspace directory in a commit.
function trees(cwd, commit) {
  if (!/^(?:HEAD|[0-9a-f]{40})$/.test(commit))
    throw new Error('Unknown commit');
  const list = execFileSync(
    'git',
    ['ls-tree', '-d', commit, '--', 'apps/', 'packages/'],
    { cwd, encoding: 'utf8' }
  );
  return new Map(
    list
      .split('\n')
      .filter(Boolean)
      .map((row) => {
        const [info, dir] = row.split('\t');
        return [dir, info.split(' ')[2]];
      })
  );
}

// Reads records until one of them contradicts this run. An unread record may
// hide a contradiction, so without a finding every read must have succeeded.
async function search(request, artifacts, match, unzip) {
  for (let start = 0; start < artifacts.length; start += parallel) {
    const results = await Promise.allSettled(
      artifacts.slice(start, start + parallel).map(async (artifact) => {
        const earlier = await readRecord(request, artifact, unzip);
        return match(earlier, artifact).map(({ workspace, digest }) => ({
          workspace,
          digest,
          run: artifact.workflow_run.id,
        }));
      })
    );
    const found = results.flatMap(({ value }) => value ?? []);
    if (found.length) return found;
    const failure = results.find(({ status }) => status === 'rejected');
    if (failure) throw failure.reason;
  }
  return [];
}

// Returns workspaces that contradict an earlier run on main. Results are kept
// no longer than these records, so no reusable result is missed.
async function contradictions({ request, current, runId, cwd, unzip }) {
  const passed = new Set(current.passed);
  const { failed } = current;
  const others = async (name) =>
    (await inventory(request, name)).filter(
      ({ workflow_run: run }) => String(run.id) !== String(runId)
    );
  if (passed.size)
    return search(
      request,
      await others(names.failed),
      (earlier) => earlier.failed.filter(({ digest }) => passed.has(digest)),
      unzip
    );
  if (!failed.length) return [];
  // A run with failures stores nothing, so only complete runs matter here.
  // Equal digests require equal closures, so a run needs reading only if all
  // directories of a failed closure have the same Git trees there. Most
  // failures come from an edit to the closure and read nothing.
  const head = trees(cwd, 'HEAD');
  const same = new Map();
  for (const artifact of await others(names.passed)) {
    const then = trees(cwd, artifact.workflow_run.head_sha);
    const candidates = failed.filter(({ dirs }) =>
      dirs.every((dir) => then.get(dir) === head.get(dir))
    );
    if (candidates.length) same.set(artifact, candidates);
  }
  return search(
    request,
    [...same.keys()],
    (earlier, artifact) =>
      same
        .get(artifact)
        .filter(({ digest }) => earlier.passed.includes(digest)),
    unzip
  );
}

// Whether a run on main may have seen a failure that no record shows. A first
// attempt that is still running is normal. A repeated attempt records nothing,
// and neither does a run started by hand.
function unwatched({ id, event, status, conclusion, run_attempt }, good) {
  if (event === 'workflow_dispatch')
    return status === 'completed' && conclusion !== 'success';
  return run_attempt !== 1 || (status === 'completed' && !good.has(id));
}

// The runs whose results may be used: the newest finished run on main and those
// before it, up to the first unwatched one. Results older than that are not
// used. Throws, so that nothing is reused, after any stop.
async function goodRuns(request, now = Date.now()) {
  if ((await inventory(request, names.stop)).length)
    throw new Error('Reuse is stopped by a contradiction on main');
  const good = new Set(
    (await inventory(request, names.good)).map((entry) => entry.workflow_run.id)
  );
  const { workflow_runs: listed = [] } = await json(
    request,
    runs + '?branch=main&per_page=50'
  );
  // A pull request from a fork's main branch is listed too.
  // Ordered by the start of the latest attempt, so a repeated old run counts as
  // new.
  const main = listed.filter(({ event }) =>
    ['push', 'workflow_dispatch'].includes(event)
  );
  if (main.some((run) => !Number.isFinite(Date.parse(run.run_started_at))))
    throw new Error('Unknown main run start time');
  // GitHub reports starts to the second. A tied good result cannot prove
  // that it came after a missing verdict, regardless of API list order.
  main.sort(
    (a, b) =>
      Date.parse(b.run_started_at) - Date.parse(a.run_started_at) ||
      Number(unwatched(b, good)) - Number(unwatched(a, good))
  );
  const usable = [];
  for (const run of main) {
    if (unwatched(run, good)) {
      if (usable.length) break;
      throw new Error('Run ' + run.id + ' on main has no good verdict');
    }
    if (run.event === 'push' && run.status === 'completed') usable.push(run);
  }
  if (!usable.length || !(now - Date.parse(usable[0].created_at) < maxAge))
    throw new Error('No recent finished run on main');
  return new Set(usable.map(({ id }) => id));
}

function output(env, name, value) {
  fs.appendFileSync(env.GITHUB_OUTPUT, name + '=' + value + '\n');
}

function writeRecord(env, cwd = process.cwd()) {
  let current = { passed: [], failed: [] };
  if (env.COMPILED !== 'skipped') {
    const {
      strictDigests,
      currentToolchain,
    } = require('./turbo-snapshot-strict');
    const dir = path.join(cwd, '.turbo/runs');
    const [name, ...more] = fs
      .readdirSync(dir)
      .filter((entry) => entry.endsWith('.json'));
    if (!name || more.length) throw new Error('Expected one run summary');
    // The digests describe HEAD, so the checked files must be those of HEAD.
    execFileSync('git', ['diff', '--quiet', 'HEAD'], { cwd });
    const stored = path.join(cwd, strictTasks);
    current = record({
      summary: JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')),
      stored: fs.existsSync(stored)
        ? JSON.parse(fs.readFileSync(stored, 'utf8'))
        : {},
      digests: strictDigests({ cwd, toolchain: currentToolchain() }).digests,
    });
    if (env.COMPILED === 'failure') {
      if (current.passed.length) throw new Error('Unexpected stored results');
    } else if (current.failed.length) throw new Error('Unexpected failures');
  }
  fs.mkdirSync(path.join(cwd, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), JSON.stringify(current));
  output(env, 'name', names[env.COMPILED === 'failure' ? 'failed' : 'passed']);
}

async function compare(
  env,
  cwd = process.cwd(),
  send = fetch,
  unzip = undefined
) {
  const found = await contradictions({
    request: client(env.GH_TOKEN, send),
    current: JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8')),
    runId: env.GITHUB_RUN_ID,
    cwd,
    unzip,
  });
  for (const { workspace, run } of found)
    console.log(
      '::error title=Type Check reuse stopped::' +
        workspace +
        ' passed and failed with the same inputs, see run ' +
        run
    );
  fs.appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    'Type Check reuse: ' + (found.length ? 'stopped' : 'good') + '.\n'
  );
  output(env, 'name', names[found.length ? 'stop' : 'good']);
}

module.exports = {
  compare,
  contradictions,
  goodRuns,
  names,
  record,
  writeRecord,
};

if (require.main === module)
  Promise.resolve()
    .then(() =>
      process.argv[2] === 'record'
        ? writeRecord(process.env)
        : compare(process.env)
    )
    .catch((error) => {
      // Without a verdict pull requests reuse nothing.
      console.error(
        '::warning title=Type Check reuse not watched::' + error.message
      );
      process.exitCode = 1;
    });

// Observe both executions. No output from this module authorizes skipping a job.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

class ObservationError extends Error {}
const repository = 'tutur3u/platform';
const workflow = '.github/workflows/turbo-unit-tests.yaml';
const indexes = [0, 1, 2, 3];
const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash = /^[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
function fingerprint(env, run) {
  const versions = ['node', 'bun', 'ruby'].map((cmd) =>
    run(cmd, ['--version'])
  );
  const inputs = [
    'RUNNER_OS',
    'RUNNER_ARCH',
    'ImageOS',
    'ImageVersion',
    'NODE_PATH',
    'GITHUB_SHA',
    'GITHUB_REPOSITORY',
    'SCRIPT_TEST_CONCURRENCY',
  ].map((k) => env[k] ?? null);
  if (inputs.slice(0, 7).some((v) => !v))
    throw new ObservationError('missing runner metadata');
  const event = [
    'GITHUB_EVENT_NAME',
    'GITHUB_REF',
    'GITHUB_HEAD_REF',
    'GITHUB_BASE_REF',
    'GITHUB_REF_NAME',
    'GITHUB_ACTOR',
  ].map((k) => env[k] ?? null);
  const invocation = [
    'node',
    'scripts/run-script-tests.js',
    '--shard=' + env.SHARD,
  ];
  return digest([versions, inputs, invocation]) + digest(event);
}

function receipt(env) {
  const plans = indexes.map((i) => env['S' + i]);
  const data = indexes.map((i) => env['F' + i]);
  if (
    !plans.every((s, i) => s === i + '-' + plans[0]?.slice(2)) ||
    !hash.test(plans[0]?.slice(2)) ||
    !data.every((s) => /^[a-f0-9]{128}$/.test(s))
  )
    throw new ObservationError('incomplete comparison');
  return [
    plans[0].slice(2),
    digest(data.map((s) => s.slice(0, 64))),
    digest(data.map((s) => s.slice(64))),
  ].join('-');
}

function one(items, name) {
  const matches = items.filter((x) => x.name === name);
  if (matches.length !== 1 || matches[0].conclusion !== 'success')
    throw new ObservationError('incomplete execution');
  return matches[0];
}
async function compare({ head, base, local, read }) {
  if (
    !sha.test(head) ||
    !sha.test(base) ||
    !local.split('-').every((s) => hash.test(s)) ||
    local.length !== 194
  )
    throw new ObservationError('invalid comparison');
  const commit = await read('commits/' + head);
  if (
    commit.sha !== head ||
    commit.parents.length !== 1 ||
    commit.parents[0].sha !== base
  )
    throw new ObservationError('different parent');
  const runs = await read(
    'actions/workflows/turbo-unit-tests.yaml/runs?event=merge_group&head_sha=' +
      head +
      '&per_page=2'
  );
  if (runs.total_count !== 1 || runs.workflow_runs.length !== 1)
    throw new ObservationError('ambiguous run');
  const [r] = runs.workflow_runs;
  if (r.status !== 'completed')
    throw new ObservationError('queue still running');
  if (
    !Number.isSafeInteger(r.id) ||
    r.id <= 0 ||
    r.head_sha !== head ||
    r.workflow_id !== 137637844 ||
    r.path !== workflow ||
    r.repository.id !== 536896722 ||
    r.repository.full_name !== repository ||
    r.head_repository.full_name !== repository ||
    r.head_repository.id !== r.repository.id ||
    r.event !== 'merge_group' ||
    r.conclusion !== 'success' ||
    r.run_attempt !== 1 ||
    !new RegExp('^gh-readonly-queue/main/pr-[1-9][0-9]*-' + base + '$').test(
      r.head_branch
    )
  )
    throw new ObservationError('different queue source');
  const { jobs, total_count } = await read(
    'actions/runs/' + r.id + '/attempts/1/jobs?per_page=100'
  );
  if (
    jobs.length !== total_count ||
    jobs.some(
      (j) => j.run_id !== r.id || j.head_sha !== head || j.run_attempt !== 1
    )
  )
    throw new ObservationError('incomplete attempt');
  one(jobs, 'Queue verdict: Test');
  one(
    one(jobs, 'Root script tests (24)').steps,
    'Require all root script shards from one plan'
  );
  for (const i of indexes) {
    const job = one(jobs, 'Root script shard (' + i + ')');
    for (const step of [
      'Check out code',
      'Setup bun',
      'Lint self-hosted runner boundaries',
      'Install dependencies',
      'Verify script-test prerequisites',
      'Run root script shard',
      'Measure root inputs',
    ])
      one(job.steps, step);
  }
  const prefix = 'Root inputs ';
  const records = jobs.filter((j) => j.name.startsWith(prefix));
  if (records.length !== 1) throw new ObservationError('ambiguous receipt');
  const remote = one(records, records[0].name)
    .name.slice(prefix.length)
    .split('-');
  if (remote.length !== 3 || !remote.every((s) => hash.test(s)))
    throw new ObservationError('invalid receipt');
  const labels = ['plan', 'runtime and command', 'event context'];
  return local
    .split('-')
    .map((s, i) => labels[i] + ' ' + (s === remote[i] ? 'matched' : 'differed'))
    .join(', ');
}
async function main(env) {
  const run = (cmd, args) =>
    execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  const output = (value) => fs.appendFileSync(env.GITHUB_OUTPUT, value + '\n');
  if (process.argv[2] === 'shard')
    return output('fingerprint' + env.SHARD + '=' + fingerprint(env, run));
  const local = receipt(env);
  if (env.GITHUB_EVENT_NAME === 'merge_group')
    return output('receipt=' + local);
  if (
    env.GITHUB_EVENT_NAME !== 'push' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_RUN_ATTEMPT !== '1' ||
    env.GITHUB_REPOSITORY !== repository
  )
    return;
  const signal = AbortSignal.timeout(15000);
  const read = async (path) => {
    const res = await fetch(
      'https://api.github.com/repos/' + repository + '/' + path,
      {
        signal,
        redirect: 'error',
        headers: { authorization: 'Bearer ' + env.GH_TOKEN },
      }
    );
    if (!res.ok) throw new ObservationError('missing evidence');
    return res.json();
  };
  const result = await compare({
    head: env.GITHUB_SHA,
    base: env.BEFORE,
    local,
    read,
  });
  fs.appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    'Fresh root tests ran on main. Queue comparison recorded for the same commit. ' +
      result +
      '. No reuse.\n'
  );
}
if (require.main === module)
  main(process.env).catch((error) => {
    const reason =
      error instanceof ObservationError
        ? error.message
        : 'request or local tool failed';
    console.log(
      'Comparison unavailable (' +
        reason +
        '). Fresh tests remain authoritative.'
    );
  });
module.exports = { compare, receipt, fingerprint };

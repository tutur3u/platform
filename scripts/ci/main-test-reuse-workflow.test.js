// Runs the job conditions of the Test workflow for one event, to show which
// jobs start with and without a proven merge queue run.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  evaluateExpression,
  truthy,
} = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const { jobs } = readWorkflow('turbo-unit-tests.yaml', { raw: true });
const needsOf = (job) => [job.needs ?? []].flat();
const TESTS = ['root-script-shards', 'test-shards'];
const SUMMARIES = ['root-script-tests', 'coverage-result', 'build'];
const PROOF = '900';
const SUCCESS = {
  plan: { run: 'true', decision: 'true' },
  changes: { code: 'true', test_shards: '[0,1,2,3]', test_shard_count: '4' },
  'check-ci': { should_run: 'true', run_checks: 'true' },
  'coverage-check-ci': { should_run: 'true', run_checks: 'true' },
};

// `kept` holds the results that a partial rerun takes from the attempt before.
function simulate({
  event = 'push',
  vars = {},
  proof = '',
  failed,
  kept = {},
  ...rest
}) {
  const github = {
    event_name: event,
    ref: event === 'push' ? 'refs/heads/main' : 'refs/heads/other',
    repository: 'tutur3u/platform',
    actor: 'someone',
    triggering_actor: 'someone',
    run_attempt: 1,
    run_number: 1231,
    event:
      event === 'pull_request'
        ? {
            pull_request: {
              draft: false,
              labels: [{ name: 'ready-for-ci' }],
              head: { repo: { full_name: 'tutur3u/platform' } },
            },
          }
        : {},
    ...rest,
  };
  const results = { ...kept };
  const visit = (id) => {
    if (results[id]) return results[id];
    const job = jobs[id];
    const direct = needsOf(job);
    direct.forEach(visit);
    const ancestors = new Set();
    const collect = (name) =>
      needsOf(jobs[name]).forEach((need) => {
        ancestors.add(need);
        collect(need);
      });
    collect(id);
    const needs = Object.fromEntries(
      direct.map((need) => [need, results[need]])
    );
    const condition = String(job.if ?? 'true');
    // Without a status function GitHub also requires success of every ancestor.
    const implicit =
      /\b(?:always|cancelled|failure|success)\(\)/u.test(condition) ||
      [...ancestors].every((need) => results[need].result === 'success');
    const starts =
      implicit &&
      truthy(evaluateExpression(condition, { github, vars, needs }));
    const outputs = !starts
      ? {}
      : id === 'queue-proof'
        ? { run_id: proof }
        : (SUCCESS[id] ?? {});
    const result = !starts ? 'skipped' : id === failed ? 'failure' : 'success';
    results[id] = { result, outputs };
    return results[id];
  };
  Object.keys(jobs).forEach(visit);
  return results;
}
const started = (options) => {
  const results = simulate(options);
  return Object.keys(results).filter((id) => results[id].result !== 'skipped');
};
const on = { MAIN_TEST_REUSE: 'enabled' };
const everything = [...TESTS, ...SUMMARIES, 'coverage-upload'];

test('a proven main push starts no test and still uploads coverage', () => {
  const results = simulate({ vars: on, proof: PROOF });
  for (const id of [...TESTS, ...SUMMARIES, 'test-shards-pr'])
    assert.equal(results[id].result, 'skipped', id);
  assert.equal(results['queue-proof'].result, 'success');
  assert.equal(results['coverage-upload'].result, 'success');
});

test('every other main push runs all tests', () => {
  for (const [name, options] of Object.entries({
    'no proof': { vars: on },
    'a failed proof job': { vars: on, failed: 'queue-proof' },
    'variable unset': { proof: PROOF },
    'variable off': { vars: { MAIN_TEST_REUSE: 'false' }, proof: PROOF },
    rerun: { vars: on, proof: PROOF, run_attempt: 2 },
    'a run number that ends in 0': { vars: on, proof: PROOF, run_number: 1230 },
    'recording unit tests': {
      vars: { ...on, UNIT_TEST_REUSE: 'compare' },
      proof: PROOF,
    },
    'reusing unit tests': {
      vars: { ...on, UNIT_TEST_REUSE: 'reuse' },
      proof: PROOF,
    },
  })) {
    const ids = started({ ...options });
    for (const id of everything) assert.ok(ids.includes(id), `${name}: ${id}`);
  }
});

test('a run without planned tests does not start the proof job', () => {
  const { 'check-ci': planned } = SUCCESS;
  for (const change of [{ should_run: 'false' }, { run_checks: 'false' }]) {
    SUCCESS['check-ci'] = { ...planned, ...change };
    try {
      const ids = started({ vars: on, proof: PROOF });
      assert.ok(!ids.includes('queue-proof'));
    } finally {
      SUCCESS['check-ci'] = planned;
    }
  }
});

test('a partial rerun of a reused run tests everything or ends red', () => {
  const first = { vars: on, proof: PROOF };
  const after = (id) => {
    const found = new Set([id]);
    for (const known of found)
      for (const next of Object.keys(jobs))
        if (needsOf(jobs[next]).includes(known)) found.add(next);
    return found;
  };
  const ran = started(first).filter((id) => id !== 'queue-proof');
  assert.ok(ran.includes('coverage-upload'));
  const complete = [];
  for (const failed of ran) {
    const before = simulate({ ...first, failed });
    const repeated = after(failed);
    const kept = Object.fromEntries(
      Object.entries(before).filter(([id]) => !repeated.has(id))
    );
    const results = simulate({ ...first, kept, run_attempt: 2 });
    if (TESTS.every((id) => results[id].result === 'success')) {
      complete.push(failed);
      continue;
    }
    // A summary that starts without all tests fails in its own steps.
    const red = ['coverage-result', 'build'].some((id) => {
      if (results[id].result === 'skipped') return false;
      const needs = Object.fromEntries(
        needsOf(jobs[id]).map((need) => [need, results[need]])
      );
      return jobs[id].steps.some((step) =>
        Object.entries(step.env ?? {}).some(
          ([name, value]) =>
            step.run.includes(`test "$${name}" = success`) &&
            (!step.if || truthy(evaluateExpression(step.if, { needs }))) &&
            evaluateExpression(value, { needs }) !== 'success'
        )
      );
    });
    assert.ok(red, failed);
  }
  assert.ok(complete.includes('check-ci'));
});

test('the variable changes nothing for any other event', () => {
  for (const options of [
    { event: 'merge_group' },
    { event: 'pull_request' },
    { event: 'workflow_dispatch', ref: 'refs/heads/main' },
    { ref: 'refs/heads/production' },
    { ref: 'refs/heads/land/one' },
    { repository: 'someone/platform' },
  ]) {
    const ids = started({ ...options, vars: on, proof: PROOF });
    assert.ok(!ids.includes('queue-proof'));
    assert.deepEqual(ids, started(options));
    for (const id of SUMMARIES) assert.ok(ids.includes(id), id);
  }
});

test('a failed shard on main is judged and blocks coverage', () => {
  const results = simulate({ vars: on, failed: 'test-shards' });
  for (const id of ['build', 'coverage-result'])
    assert.notEqual(results[id].result, 'skipped', id);
  assert.equal(results['coverage-upload'].result, 'skipped');
});

test('only the recorded proof lets jobs skip their tests', () => {
  const job = jobs['queue-proof'];
  assert.equal(job.outputs.run_id, '${{ steps.record.outputs.run_id }}');
  assert.equal(job['continue-on-error'], true);
  assert.deepEqual(job.permissions, { actions: 'read', contents: 'read' });
  const record = job.steps.at(-1);
  assert.equal(record.id, 'record');
  assert.equal(record.name, 'Record the proven queue run');
  assert.equal(job.name, 'Reuse the Test result of the merge queue');
  assert.equal(record.if, "steps.proof.outputs.run_id != ''");
  assert.match(
    record.run.trim(),
    /echo "run_id=\$RUN_ID" >> "\$GITHUB_OUTPUT"$/u
  );
});

test('the coverage of the queue run is passed on before the proof is recorded', () => {
  const [download, upload, record] = jobs['queue-proof'].steps.slice(-3);
  assert.equal(record.id, 'record');
  for (const step of [download, upload]) {
    assert.equal(step.if, record.if);
    assert.equal(step['continue-on-error'], undefined);
  }
  assert.equal(download.with['run-id'], '${{ steps.proof.outputs.run_id }}');
  assert.equal(upload.with.path, download.with.path);
  assert.equal(upload.with['if-no-files-found'], 'error');
  const [own] = readWorkflow('codecov.yaml').jobs.test.steps.filter((step) =>
    step.uses?.startsWith('actions/download-artifact@')
  );
  assert.equal(own.with.pattern, 'coverage-shard-*');
  assert.match(upload.with.name, /^coverage-shard-[a-z]+$/u);
});

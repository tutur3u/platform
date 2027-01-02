const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { evaluateExpression } = require('./github-expression-test-helper');
const { plan } = require('./public-test-shard');
const { defaultShards } = require('../fleet-ci/shards');

const { jobs } = readWorkflow('turbo-unit-tests.yaml');
const count = Number(
  jobs.changes.steps.find((s) => s.id === 'machines').env.MACHINES
);
const indexes = Array.from({ length: count }, (_, i) => i);

test('public, fleet and both hosted paths use the same unit partitions', () => {
  assert.equal(count, 6);
  const units = defaultShards().filter(({ id }) => id.startsWith('unit-'));
  assert.equal(units.length, count);
  const matrix = readWorkflow('public-merged-main-tests.yaml').jobs.shards
    .strategy.matrix.include;
  assert.deepEqual(
    matrix.filter(({ kind }) => kind === 'unit').map(({ shard }) => shard),
    indexes
  );
  for (const i of indexes) {
    const command = `scripts/ci/run-test-shard.js ${i} ${count}`;
    assert.ok(units[i].command.endsWith('node ' + command));
    assert.equal(
      plan('unit', i).commands[0].argv.slice(1).join(' '),
      command + ' --coverage'
    );
  }
  for (const id of ['test-shards', 'test-shards-pr']) {
    const worker = jobs[id];
    assert.deepEqual(
      Object.keys(worker.outputs),
      indexes.map((i) => `shard${i}`)
    );
    for (const i of indexes)
      assert.equal(
        worker.outputs[`shard${i}`],
        '${{ steps.parts.outputs.shard' + i + ' }}'
      );
    const at = worker.steps.findIndex((s) => s.id === 'parts');
    assert.equal(worker.steps[at - 1].name, 'Test');
    assert.equal(
      worker.steps[at].run,
      'node scripts/ci/unit-coverage-parts.js'
    );
    assert.match(worker.steps[at + 1].with.path, /coverage-parts\/\*\.txt/);
  }
});

test('every unit partition must pass for both the summary and the queue', () => {
  const verdict = jobs['queue-verdict'];
  const summary = jobs.build.steps.find((s) => s.env?.UNIT_PARTS);
  const needs = Object.fromEntries(
    verdict.needs.map((id) => [id, { result: 'success', outputs: {} }])
  );
  needs.plan.outputs = { run: 'true', decision: 'true' };
  needs.changes.outputs.code = 'true';
  needs['test-shards'] = { result: 'skipped' };
  const outputs = needs['test-shards-pr'].outputs;
  for (const i of indexes) outputs[`shard${i}`] = 'passed';
  const check = (expected) => {
    const env = {
      UNIT_PARTS: evaluateExpression(summary.env.UNIT_PARTS, { needs }),
      TEST_RESULT: evaluateExpression(summary.env.TEST_RESULT, { needs }),
      RUST_QUALIFICATION_REQUIRED: 'false',
    };
    assert.equal(
      spawnSync('bash', ['-e', '-c', summary.run], {
        env: { ...process.env, ...env },
      }).status === 0,
      expected
    );
    assert.equal(
      evaluateExpression(verdict.steps[0].env.PASSED, { needs }),
      expected
    );
  };
  check(true);
  for (const key of Object.keys(outputs)) {
    delete outputs[key];
    check(false);
    for (const state of ['failure', 'cancelled', 'skipped']) {
      outputs[key] = state;
      check(false);
    }
    outputs[key] = 'passed';
  }
});

test('merged coverage requires every part and every recorded report', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-coverage-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const output = path.join(cwd, 'output');
  const steps = readWorkflow('codecov.yaml').jobs.test.steps;
  const verify = steps.findIndex(
    (s) => s.name === 'Verify every downloaded coverage report'
  );
  assert.ok(verify > 0 && steps[verify + 1].uses.startsWith('codecov/'));
  const run = (args, env) =>
    spawnSync(process.execPath, args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
  const collect = (i) =>
    run([require.resolve('./unit-coverage-parts')], {
      SHARD: String(i),
      GITHUB_OUTPUT: output,
    });
  const verifyAll = () =>
    run(['-e', steps[verify].with.script], { SHARDS: String(count) });
  for (const i of indexes) {
    const dir = path.join(cwd, 'runner');
    fs.mkdirSync(dir);
    for (const workspace of [
      'apps/web',
      'packages/ui',
      'packages/tasks-ui',
      'packages/meet-core',
    ]) {
      const part = path.join(dir, workspace, 'coverage', `shard-${i + 1}`);
      fs.mkdirSync(part, { recursive: true });
      fs.writeFileSync(path.join(part, 'coverage-final.json'), '{}');
    }
    const result = spawnSync(
      process.execPath,
      [require.resolve('./unit-coverage-parts')],
      {
        cwd: dir,
        env: { ...process.env, SHARD: String(i), GITHUB_OUTPUT: output },
        encoding: 'utf8',
      }
    );
    assert.equal(result.status, 0, result.stderr);
    for (const name of fs.readdirSync(dir))
      fs.cpSync(path.join(dir, name), path.join(cwd, name), {
        recursive: true,
      });
    fs.rmSync(dir, { recursive: true });
    if (i < count - 1) assert.notEqual(verifyAll().status, 0);
  }
  assert.equal(
    fs.readFileSync(output, 'utf8'),
    indexes.map((i) => `shard${i}=passed\n`).join('')
  );
  const success = verifyAll();
  assert.equal(success.status, 0, success.stderr);
  const report = path.join(
    cwd,
    'apps/web/coverage/shard-6/coverage-final.json'
  );
  fs.writeFileSync(report, 'changed');
  assert.notEqual(verifyAll().status, 0);
  fs.unlinkSync(report);
  assert.notEqual(verifyAll().status, 0);
  assert.notEqual(collect(5).status, 0);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { runWorkflowGate } = require('./workflow-gate-test-helper');
const {
  commandForShard,
  commandForMeetCore,
  discoverPackages,
  planShards,
  planUnitShards,
} = require('./test-shards.js');

const root = path.resolve(__dirname, '../..');
const readWorkflow = (name) =>
  JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml';require 'json';puts JSON.generate(YAML.load_file(ARGV[0]))",
        path.join(root, '.github/workflows', name),
      ],
      { encoding: 'utf8' }
    )
  );

test('every enabled workspace runs exactly once, with identical unit and coverage partitioning', () => {
  const packages = discoverPackages(root);
  const plan = planUnitShards(root, 4);
  const assigned = plan.flatMap((shard) => shard.packages);
  assert.equal(new Set(assigned).size, packages.length - 1);
  assert.deepEqual(
    [...assigned].sort(),
    packages
      .map((pkg) => pkg.name)
      .filter((name) => name !== '@tuturuuu/meet-core')
      .sort()
  );
  assert.ok(!assigned.includes('@tuturuuu/tanstack-web'));
  assert.deepEqual(
    plan.map(({ meetCore }) => meetCore),
    ['1/4', '2/4', '3/4', '4/4']
  );
  for (let index = 0; index < 4; index++) {
    const unit = commandForShard(plan, index);
    assert.deepEqual(commandForShard(plan, index, true), [
      ...unit,
      '--coverage',
    ]);
    assert.ok(unit.includes('--maxWorkers=2'));
    assert.ok(unit.includes('--concurrency=2'));
    assert.ok(!unit.includes('--passWithNoTests'));
    const meet = commandForMeetCore(plan[index], true);
    assert.ok(meet.includes(`--shard=${index + 1}/4`));
    assert.ok(
      meet.includes(`--coverage.reportsDirectory=coverage/shard-${index + 1}`)
    );
  }
});

test('the duration sequencer covers discovered files exactly once, including untimed files', async () => {
  const meetCore = path.join(root, 'packages/meet-core');
  const { default: Sequencer } = await import(
    pathToFileURL(path.join(meetCore, 'ci-test-sequencer.mjs'))
  );
  const files = [
    ...Object.keys(require('../../packages/meet-core/ci-test-durations.json')),
    'src/new.test.ts',
  ].map((file) => ({ moduleId: path.join(meetCore, file) }));
  const partition = (index) =>
    new Sequencer({ config: { root: meetCore, shard: { index, count: 4 } } });
  const shards = await Promise.all(
    [1, 2, 3, 4].map((i) => partition(i).shard(files))
  );
  assert.deepEqual(new Set(shards.flat()), new Set(files));
  assert.equal(shards.flat().length, files.length);
  for (let i = 0; i < shards.length; i++) {
    assert.ok(shards[i].length);
    assert.deepEqual(
      await partition(i + 1).shard([...files].reverse()),
      shards[i]
    );
  }
});

test('new suites join automatically and generated/dependency files do not inflate weights', (t) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'test-shards-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  fs.mkdirSync(path.join(fixture, 'packages'));
  const directory = path.join(fixture, 'apps', 'new-app');
  fs.mkdirSync(path.join(directory, 'node_modules'), { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ name: '@test/new-app', scripts: { test: 'vitest run' } })
  );
  fs.writeFileSync(path.join(directory, 'new.test.ts'), '');
  fs.writeFileSync(path.join(directory, 'node_modules', 'vendor.test.ts'), '');
  assert.deepEqual(discoverPackages(fixture), [
    { name: '@test/new-app', weight: 1 },
  ]);
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name: 'invalid; command',
      scripts: { test: 'vitest run' },
    })
  );
  assert.throws(() => discoverPackages(fixture), /Invalid test workspace/);
});

test('largest suites start in separate shards and invalid or empty shards fail', () => {
  const packages = [10, 20, 30, 40].map((weight) => ({
    name: `pkg-${weight}`,
    weight,
  }));
  assert.deepEqual(
    planShards(packages, 2).map((shard) => shard.weight),
    [50, 50]
  );
  for (const invalid of [0, -1, 1.5, 5, NaN])
    assert.throws(() => planShards(packages, invalid));
  assert.throws(() => commandForShard(planShards(packages, 2), 2));
  assert.throws(() => commandForShard([{ packages: [] }], 0));
});

test('all matrix failures propagate through stable required check names', () => {
  for (const [file, gate, workers, expectedName] of [
    ['mobile.yaml', 'build', 'tests', 'build'],
    ['turbo-unit-tests.yaml', 'build', 'test-shards', 'Unit Tests (24)'],
  ]) {
    const workflow = readWorkflow(file);
    const job = workflow.jobs[gate];
    assert.equal(job.name, expectedName);
    assert.ok(job.needs.includes(workers));
    assert.match(
      job.if,
      file === 'mobile.yaml' ? /always\(\)/ : /!cancelled\(\)/
    );
    assert.equal(workflow.jobs[workers].strategy['fail-fast'], false);
    const shards = workflow.jobs[workers].strategy.matrix.shard;
    if (file === 'mobile.yaml') {
      assert.ok(Array.isArray(shards) && shards.length > 0);
      assert.deepEqual(
        shards,
        shards.map((_, index) => index)
      );
    } else {
      assert.deepEqual(shards, [0, 1, 2, 3]);
    }
    const check = job.steps.find(
      (step) =>
        step.env?.TEST_RESULT && !step.name.startsWith('Documentation-only')
    );
    assert.match(
      check.env.TEST_RESULT,
      new RegExp(`needs\\.${workers}\\.result`)
    );
    // Run Actions' fail-fast shell with every unrelated prerequisite satisfied.
    const successful = {
      CHANGES_RESULT: 'success',
      CODE: 'true',
      RUST_QUALIFICATION_REQUIRED: 'false',
      TEST_RESULT: 'success',
      QUALITY_RESULT: 'success',
      REALTIME_RESULT: 'success',
      ROOT_SCRIPT_RESULT: 'success',
      DUPLICATE_RESULT: 'skipped',
      DUPLICATE_RUN_CHECKS: '',
    };
    const required = [
      'TEST_RESULT',
      ...(file === 'mobile.yaml' ? ['QUALITY_RESULT', 'REALTIME_RESULT'] : []),
      ...(file === 'turbo-unit-tests.yaml' ? ['ROOT_SCRIPT_RESULT'] : []),
    ];
    if (file === 'mobile.yaml') {
      assert.ok(job.needs.includes('realtime-parity'));
      assert.match(check.env.REALTIME_RESULT, /needs\.realtime-parity\.result/);
    }
    if (file === 'turbo-unit-tests.yaml') {
      assert.ok(job.needs.includes('root-script-tests'));
      assert.match(
        job.steps.find((step) => step.env?.ROOT_SCRIPT_RESULT).env
          .ROOT_SCRIPT_RESULT,
        /needs\.root-script-tests\.result/
      );
    }
    for (const dependency of required) {
      for (const state of ['failure', 'cancelled', 'skipped', '']) {
        assert.notEqual(
          runWorkflowGate(job, { ...successful, [dependency]: state }).status,
          0
        );
      }
    }
    assert.equal(runWorkflowGate(job, successful).status, 0);
    assert.match(
      workflow.concurrency['cancel-in-progress'],
      /github\.event_name == 'push'/
    );
  }
});

test('coverage is uploaded only after all complete workspace artifacts are collected', () => {
  const workflow = readWorkflow('turbo-unit-tests.yaml');
  const producer = workflow.jobs['test-shards'].steps.find((step) =>
    step.uses?.startsWith('actions/upload-artifact')
  );
  assert.equal(producer.with['if-no-files-found'], 'error');
  assert.match(producer.with.path, /apps\/\*\/coverage/);
  assert.match(producer.with.path, /packages\/\*\/coverage/);
  const steps = readWorkflow('codecov.yaml').jobs.test.steps;
  const download = steps.findIndex((step) =>
    step.uses?.startsWith('actions/download-artifact')
  );
  const upload = steps.findIndex((step) => step.uses?.startsWith('codecov/'));
  assert.ok(download >= 0 && upload > download);
  assert.equal(steps[download].with['merge-multiple'], true);
  assert.equal(steps[download].with.pattern, 'coverage-shard-*');
});

test('the four-worker plan budgets both slots for the Web tail', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-tail-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'packages'));
  fs.mkdirSync(path.join(root, 'scripts/ci'), { recursive: true });
  const times = {
    '@tuturuuu/web': 60,
    a: 45,
    b: 45,
    c: 45,
    d: 40,
    e: 40,
    f: 40,
    g: 10,
  };
  for (const name of Object.keys(times)) {
    const dir = path.join(root, 'apps', path.basename(name));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name, scripts: { test: 'vitest run' } })
    );
  }
  fs.writeFileSync(
    path.join(root, 'scripts/ci/test-shard-durations.json'),
    JSON.stringify(times)
  );
  const plan = planUnitShards(root, 4);
  const web = plan.find((shard) => shard.packages.includes('@tuturuuu/web'));
  assert.deepEqual(web.packages, ['@tuturuuu/web']);
  assert.equal(web.weight, 120);
  assert.equal(planUnitShards(root, 1)[0].weight, 325);
});

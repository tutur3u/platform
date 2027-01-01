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
  commandForParts,
  commandsForLanes,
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

for (const count of [4, 6]) {
  test(`every workspace runs once across ${count} shards with or without coverage`, () =>
    checkPlan(count));
  test(`the sequencer covers each file once across ${count} shards, including new files`, () =>
    checkFiles(count));
}

function checkPlan(count) {
  const packages = discoverPackages(root);
  const plan = planUnitShards(root, count);
  const assigned = plan.flatMap((shard) => shard.packages);
  const split = [
    ['@tuturuuu/web', '@tuturuuu/meet-core'],
    ['@tuturuuu/ui', '@tuturuuu/tasks-ui'],
  ];
  assert.equal(new Set(assigned).size, assigned.length);
  assert.deepEqual(
    [...assigned].sort(),
    packages
      .map((pkg) => pkg.name)
      .filter((name) => !split.flat().includes(name))
      .sort()
  );
  assert.ok(!assigned.includes('@tuturuuu/tanstack-web'));
  assert.deepEqual(
    plan.map(({ part }) => part),
    Array.from({ length: count }, (_, i) => `${i + 1}/${count}`)
  );
  for (let index = 0; index < count; index++) {
    const unit = commandForShard(plan, index);
    assert.deepEqual(commandForShard(plan, index, true), [
      ...unit,
      '--coverage',
    ]);
    assert.ok(unit.includes('--maxWorkers=2'));
    assert.ok(unit.includes('--concurrency=2'));
    assert.ok(!unit.includes('--passWithNoTests'));
    assert.equal(plan[index].lanes.length, 2);
    assert.deepEqual(plan[index].lanes.flat(), plan[index].packages);
    for (const [lane, command] of commandsForLanes(
      plan[index],
      true
    ).entries()) {
      assert.deepEqual(
        command.filter((arg) => /^--filter=[^!]/.test(arg)),
        plan[index].lanes[lane].map((name) => `--filter=${name}`)
      );
      assert.ok(command.includes('--concurrency=1'));
      assert.ok(command.includes('--maxWorkers=2'));
      assert.equal(command.at(-1), '--coverage');
    }
    assert.deepEqual(
      plan[index].split.map((names) => [...names].sort()),
      split.map((names) => [...names].sort())
    );
    for (const names of plan[index].split) {
      const parts = commandForParts(names, plan[index].part, true);
      assert.deepEqual(
        parts.slice(0, -2),
        commandForParts(names, plan[index].part, false)
      );
      for (const name of names) assert.ok(parts.includes(`--filter=${name}`));
      assert.ok(parts.includes('--concurrency=1'));
      assert.ok(parts.includes(`--shard=${index + 1}/${count}`));
      assert.ok(
        parts.includes(
          `--coverage.reportsDirectory=coverage/shard-${index + 1}`
        )
      );
    }
  }
}

async function checkFiles(count) {
  const meetCore = path.join(root, 'packages/meet-core');
  const { default: Sequencer } = await import(
    pathToFileURL(path.join(meetCore, 'ci-test-sequencer.mjs'))
  );
  const files = [
    ...Object.keys(require('../../packages/meet-core/ci-test-durations.json')),
    'src/new.test.ts',
  ].map((file) => ({ moduleId: path.join(meetCore, file) }));
  const partition = (index) =>
    new Sequencer({ config: { root: meetCore, shard: { index, count } } });
  const shards = await Promise.all(
    Array.from({ length: count }, (_, i) => partition(i + 1).shard(files))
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
}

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
  for (let i = 0; i < 12; i++) {
    const dir = path.join(fixture, 'packages', 'pkg-' + i);
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'pkg-' + i, scripts: { test: 'vitest run' } })
    );
  }
  for (const count of [4, 6]) {
    assert.equal(
      planUnitShards(fixture, count)
        .flatMap((s) => s.packages)
        .filter((name) => name === '@test/new-app').length,
      1
    );
  }
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name: 'invalid; command',
      scripts: { test: 'vitest run' },
    })
  );
  assert.throws(() => discoverPackages(fixture), /Invalid test workspace/);
});

test('estimated suite growth preserves the placement of measured suites', () => {
  const measured = [30, 20, 12, 8].map((weight) => ({
    name: String(weight),
    weight,
  }));
  const placement = (weight) =>
    planShards([...measured, { name: 'new', estimated: true, weight }], 2).map(
      (shard) => shard.packages.filter((name) => name !== 'new')
    );
  assert.deepEqual(placement(1), placement(50));
  assert.deepEqual(placement(50), [
    ['30', '8'],
    ['20', '12'],
  ]);
  // A long suite counts at once: 80 would otherwise join a full shard.
  const long = [60, 50, 40].map((weight) => ({ name: String(weight), weight }));
  assert.deepEqual(
    planShards([...long, { name: 'new', estimated: true, weight: 80 }], 2).map(
      ({ weight }) => weight
    ),
    [120, 110]
  );
});

test('a long suite without a stored time is estimated from its files and reported', (t) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'unmeasured-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const durations = {};
  const add = (name, files) => {
    const dir = path.join(fixture, 'packages', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name, scripts: { test: 'x' } })
    );
    for (let i = 0; i < files; i++)
      fs.writeFileSync(path.join(dir, `${i}.test.ts`), '');
  };
  for (const name of ['a', 'b', 'c', 'd']) {
    add(name, 1);
    durations[name] = 10;
  }
  add('short', 5);
  add('long', 200);
  fs.mkdirSync(path.join(fixture, 'apps'));
  fs.mkdirSync(path.join(fixture, 'scripts/ci'), { recursive: true });
  fs.writeFileSync(
    path.join(fixture, 'scripts/ci/test-shard-durations.json'),
    JSON.stringify(durations)
  );
  const plan = planUnitShards(fixture, 2);
  assert.deepEqual(plan[0].unmeasured, ['long']);
  assert.equal(
    plan.reduce((sum, { weight }) => sum + weight, 0),
    4 * 10 + 5 * 0.6 + 200 * 0.6
  );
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
      assert.equal(
        shards,
        '${{ fromJSON(needs.changes.outputs.test_shards) }}'
      );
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
      UNIT_PARTS: JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 6 }, (_, i) => [`shard${i}`, 'passed'])
        )
      ),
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

test('one setting decides how many runners share the unit tests', (t) => {
  const { jobs } = readWorkflow('turbo-unit-tests.yaml');
  assert.equal(
    jobs.changes.outputs.test_shards,
    '${{ steps.machines.outputs.shards }}'
  );
  // A rerun of single shards must keep the count of the whole matrix.
  assert.equal(
    jobs.changes.outputs.test_shard_count,
    '${{ steps.machines.outputs.count }}'
  );
  const step = jobs.changes.steps.find(({ id }) => id === 'machines');
  for (const id of ['test-shards', 'test-shards-pr']) {
    assert.ok(jobs[id].needs.includes('changes'));
    assert.equal(
      jobs[id].strategy.matrix.shard,
      '${{ fromJSON(needs.changes.outputs.test_shards) }}'
    );
    assert.equal(
      jobs[id].steps.find(({ name }) => name === 'Test').with.command,
      'node scripts/ci/run-test-shard.js ${{ matrix.shard }} ${{ needs.changes.outputs.test_shard_count }} --coverage'
    );
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'test-machines-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const output = path.join(directory, 'output');
  const list = (machines) => {
    fs.writeFileSync(output, '');
    execFileSync('bash', ['-c', step.run], {
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        MACHINES: machines,
      },
      stdio: 'pipe',
    });
    return fs.readFileSync(output, 'utf8');
  };
  assert.equal(
    list(step.env.MACHINES),
    `shards=${JSON.stringify([...Array(Number(step.env.MACHINES)).keys()])}\ncount=${step.env.MACHINES}\n`
  );
  assert.equal(
    planUnitShards(root, Number(step.env.MACHINES)).length,
    Number(step.env.MACHINES)
  );
  assert.equal(list('1'), 'shards=[0]\ncount=1\n');
  assert.equal(list('4'), 'shards=[0,1,2,3]\ncount=4\n');
  assert.equal(list('8'), 'shards=[0,1,2,3,4,5,6,7]\ncount=8\n');
  for (const invalid of ['', '0', '10', '4; exit 0', '1.5'])
    assert.throws(() => list(invalid));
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

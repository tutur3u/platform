const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { durations, readLog } = require('./update-test-shard-durations.js');

const MEET_CORE = '@tuturuuu/meet-core';
const UI = '@tuturuuu/ui';

// A stand-in for Bun that records each command and prints one task per
// workspace in two halves, so that unordered lanes would mix their output. A
// lane waits for the other one to start; lanes that run one after the other
// reach the limit and end before the second start.
const bun = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const note = (event) => fs.appendFileSync(process.env.EVENTS, JSON.stringify({ event, args }) + '\\n');
const names = args.filter((arg) => /^--filter=[^!]/.test(arg)).map((arg) => arg.slice(9));
const wait = () => new Promise((resolve) => setTimeout(resolve, 60));
(async () => {
  note('start');
  const limit = Date.now() + 10_000;
  const started = () => fs.readFileSync(process.env.EVENTS, 'utf8').split('"event":"start"').length - 1;
  while (started() < 2 && Date.now() < limit) await wait();
  for (const name of names) {
    process.stdout.write('::group::' + name + '\\nfirst ' + name + '\\n');
    await wait();
    process.stdout.write('last ' + name + '\\n::endgroup::\\n');
  }
  if (process.env.OUTSIDE) await fetch(process.env.OUTSIDE).catch(() => {});
  note('end');
  if (names.includes(process.env.FAILING)) process.exitCode = 3;
})();
`;

function runShard(t, failing = '', outside = '') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-test-shard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const scripts = path.join(root, 'scripts/ci');
  fs.mkdirSync(scripts, { recursive: true });
  fs.mkdirSync(path.join(root, 'apps'));
  for (const name of [
    'run-test-shard.js',
    'test-shards.js',
    'disposable-redis.js',
    'refuse-outside-connections.cjs',
    'unit-test-outside.js',
  ])
    fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
  const times = {
    a: 90,
    b: 80,
    c: 70,
    d: 60,
    e: 20,
    f: 10,
    [MEET_CORE]: 40,
    [UI]: 30,
  };
  for (const name of Object.keys(times)) {
    const directory = path.join(root, 'packages', path.basename(name));
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, 'package.json'),
      JSON.stringify({ name, scripts: { test: 'vitest run' } })
    );
  }
  fs.writeFileSync(
    path.join(scripts, 'test-shard-durations.json'),
    JSON.stringify(times)
  );
  const events = path.join(root, 'events');
  fs.writeFileSync(path.join(root, 'bun'), bun, { mode: 0o700 });
  const result = spawnSync(
    process.execPath,
    ['scripts/ci/run-test-shard.js', '0', '2'],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        PATH: root + path.delimiter + process.env.PATH,
        HOME: root,
        EVENTS: events,
        FAILING: failing,
        OUTSIDE: outside,
      },
    }
  );
  const [plan, ...output] = result.stdout.trim().split('\n');
  return {
    status: result.status,
    stderr: result.stderr,
    output,
    plan: JSON.parse(plan),
    events: fs
      .readFileSync(events, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
  };
}

const isPart = ({ args }) => args.some((arg) => arg.startsWith('--shard='));

test('both lanes start together, and each lane runs its split suites last', (t) => {
  const { status, plan, events, output } = runShard(t);
  assert.equal(status, 0);
  assert.equal(plan.lanes.length, 2);
  assert.deepEqual(plan.lanes.flat(), plan.packages);
  const lanes = events.filter((event) => !isPart(event));
  assert.deepEqual(
    lanes.map(({ event }) => event),
    ['start', 'start', 'end', 'end']
  );
  const filters = lanes
    .filter(({ event }) => event === 'start')
    .flatMap(({ args }) => {
      assert.ok(args.includes('--concurrency=1'));
      return args.filter((arg) => /^--filter=[^!]/.test(arg));
    });
  assert.deepEqual(
    filters.sort(),
    plan.packages.map((name) => `--filter=${name}`).sort()
  );
  assert.deepEqual(plan.split, [[MEET_CORE], [UI]]);
  assert.equal(events.filter(isPart).length, 4);
  for (const [lane, [name]] of plan.split.entries()) {
    const find = (wanted, workspace) =>
      events.findIndex(
        ({ event, args }) =>
          event === wanted && args.includes(`--filter=${workspace}`)
      );
    const start = find('start', name);
    assert.ok(events[start].args.includes('--shard=1/2'));
    assert.ok(start > find('end', plan.lanes[lane][0]));
  }
  // Every task is printed as one uninterrupted block.
  assert.equal(output.length, 4 * (plan.packages.length + 2));
  for (let line = 0; line < output.length; line += 4) {
    const name = output[line].replace('::group::', '');
    assert.deepEqual(output.slice(line, line + 4), [
      `::group::${name}`,
      `first ${name}`,
      `last ${name}`,
      '::endgroup::',
    ]);
  }
});

test('a failure in either lane fails the shard', (t) => {
  const { lanes, split } = runShard(t).plan;
  for (const lane of [0, 1]) {
    const early = runShard(t, lanes[lane][0]);
    assert.equal(early.status, 3);
    // Only the other lane goes on to its split suites.
    const parts = early.events.filter(isPart);
    assert.equal(parts.length, 2);
    assert.ok(parts[0].args.includes(`--filter=${split[1 - lane][0]}`));
    assert.equal(runShard(t, split[lane][0]).status, 3);
  }
});

test('a swallowed outside connection fails a shard whose tests all pass', (t) => {
  const { status, stderr } = runShard(t, '', 'https://service.invalid/rest');
  assert.equal(status, 1);
  assert.match(
    stderr,
    /^Refused a connection to service\.invalid from .*bun$/mu
  );
});

test('durations come from the start of the tests to the end of the task', () => {
  const log = (end, start) =>
    [
      `2026-01-01T${end}.1234567Z ##[group]@test/app:test`,
      `2026-01-01T${end}.1234567Z \u001b[2m   Start at \u001b[22m ${start}`,
      `2026-01-01T${end}.1234567Z    Start at  00:00:00`,
      `2026-01-01T${end}.1234567Z ##[endgroup]`,
      `2026-01-01T${end}.1234567Z    Start at  00:00:00`,
      `2026-01-01T${end}.1234567Z ##[group]${MEET_CORE}:test`,
      `2026-01-01T${end}.1234567Z $ vitest run "--maxWorkers=2" "--shard=1/4"`,
      `2026-01-01T${end}.1234567Z    Start at  ${start}`,
      `2026-01-01T${end}.1234567Z ##[endgroup]`,
    ].join('\n');
  assert.deepEqual(
    [...readLog(log('10:02:05', '10:00:00'))],
    [
      ['@test/app', 125],
      [MEET_CORE, 500],
    ]
  );
  assert.equal(readLog(log('00:00:20', '23:59:50')).get('@test/app'), 30);
  // Jest and node:test print the length of the run instead of its start.
  const time = '2026-01-01T10:00:00.1234567Z ';
  assert.deepEqual(
    [
      ...readLog(
        [
          time + '##[group]@test/jest:test',
          time + 'Time:        200.934 s, estimated 210 s',
          time + '##[endgroup]',
          time + 'Time:        5 s',
          time + '##[group]@test/node:test',
          time + '\u2139 duration_ms 6659.537164',
          time + '##[endgroup]',
          time + '##[group]@test/both:test',
          time + '\u2139 duration_ms 160.5',
          time + '   Start at  09:58:27',
          time + '##[endgroup]',
        ].join('\n')
      ),
    ],
    [
      ['@test/jest', 201],
      ['@test/node', 7],
      ['@test/both', 93],
    ]
  );
  assert.deepEqual(
    durations(
      [
        log('10:00:10', '10:00:00'),
        log('10:00:30', '10:00:00'),
        log('10:01:30', '10:00:00'),
      ],
      { '@test/app': 1, '@test/unmeasured': 7 }
    ),
    { '@test/app': 30, [MEET_CORE]: 120, '@test/unmeasured': 7 }
  );
});

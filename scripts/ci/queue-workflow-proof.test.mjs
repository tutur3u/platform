import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from './queue-workflow-proof.mjs';
import {
  CHECKING,
  compare,
  DECIDING,
  PROTECTED,
  READ,
} from './queue-workflow-rules.mjs';

const { readWorkflow } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper'
);
const root = fileURLToPath(new URL('../../', import.meta.url));
const TEST = '.github/workflows/turbo-unit-tests.yaml';
const TYPES = '.github/workflows/type-check.yaml';
const PLAN = '.github/workflows/ci-plan.yaml';
const AUDIT = '.github/workflows/main-queue-audit.yaml';
const PROOF = '.github/workflows/queue-workflow-proof.yaml';
const QUEUE_PROOF = 'scripts/ci/queue-test-proof.mjs';
const RECEIPTS = 'scripts/ci/trusted-public-receipts.js';
const COMPARISON = 'scripts/ci/root-queue-comparison.js';

const parsed = new Map();
function parse(text) {
  if (!parsed.has(text)) parsed.set(text, parseYaml(text));
  return structuredClone(parsed.get(text));
}
const live = Object.fromEntries(
  READ.map((path) => [path, readFileSync(join(root, path), 'utf8')])
);

// The other files that fix the number of shards, reduced to that number.
const CODECOV = '.github/workflows/codecov.yaml';
const COVERAGE = 'scripts/ci/unit-coverage-parts.js';
function places(shards) {
  const all = Array.from({ length: shards }, (_, i) => i);
  return {
    [CODECOV]: `if (process.env.SHARDS !== '${shards}') {}`,
    [COVERAGE]: `/^[0-${shards - 1}]$/`,
    'scripts/ci/release-relevant-ci.mjs': `const units = [${all.join(', ')}]`,
    'scripts/ci/check-completed-validation.js': `const unitShardJobs = [${all.join(', ')}]`,
    'scripts/ci/public-test-shard.js': `const UNIT_SHARDS = ${shards};`,
    '.github/workflows/public-merged-main-tests.yaml': all
      .map((i) => `  - kind: unit\n    shard: ${i}\n    `)
      .join(''),
    'scripts/fleet-ci/shards.js': `const UNIT_SHARDS = ${shards};`,
  };
}

// Modelled on #8984, which moved Test from four to six shards. The workflow is
// the one of its base commit without the jobs for reuse and Rust, the scripts
// are excerpts. UNIT_SHARDS in public-test-shard.js is an addition: #8984 had no
// such constant.
function landed() {
  const dir = mkdtempSync(join(tmpdir(), 'queue-workflow-'));
  try {
    cpSync(join(root, 'scripts/ci/fixtures/queue-workflow-8984'), dir, {
      recursive: true,
    });
    const read = (shards) => ({
      ...live,
      ...places(shards),
      ...Object.fromEntries(
        [TEST, QUEUE_PROOF, RECEIPTS].map((path) => [
          path,
          readFileSync(join(dir, `${path.split('/').pop()}.txt`), 'utf8'),
        ])
      ),
    });
    const old = read(4);
    execFileSync('git', ['apply', 'landed.patch'], {
      cwd: dir,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() },
    });
    return { old, next: read(6) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
const real = landed();
// The complete file as #8984 landed it. The one of its base had no constant either.
const withoutConstant = readFileSync(
  join(
    root,
    'scripts/ci/fixtures/queue-workflow-8984/public-test-shard.js.txt'
  ),
  'utf8'
);

function edit(texts, path, from, to) {
  const count = texts[path].split(from).length - 1;
  assert.ok(count, `${path} no longer contains ${from}`);
  return { ...texts, [path]: texts[path].replaceAll(from, () => to) };
}

test('accepts a move to six shards like #8984, with one constant added', () => {
  const { changed, problems, notices } = compare(real.next, real.old, parse);
  assert.deepEqual(problems, []);
  assert.deepEqual(changed, [TEST, QUEUE_PROOF, RECEIPTS]);
  assert.match(
    notices.join('\n'),
    /"Require every unit-test shard" adds: node/u
  );
  assert.match(notices.join('\n'), /adds "Check split reports/u);
});

test('refuses #8984 as it landed, because one file does not state its shards', () => {
  const shard = 'scripts/ci/public-test-shard.js';
  assert.doesNotMatch(withoutConstant, /UNIT_SHARDS/u);
  const next = { ...real.next, [shard]: withoutConstant };
  assert.deepEqual(compare(next, real.old, parse).problems, [
    `${shard} does not match 6 unit test shards`,
  ]);
});

test('accepts fewer shards when every reader follows', () => {
  const back = compare(real.old, real.next, parse);
  // The old verdict did not ask for each shard, so the way back stays closed.
  assert.match(back.problems.join('\n'), /another `env.PASSED`/u);

  let five = edit(real.next, TEST, "MACHINES: '6'", "MACHINES: '5'");
  assert.ok(compare(five, real.next, parse).problems.length);
  five = edit(five, TEST, 'i < 6', 'i < 5');
  five = edit(
    five,
    TEST,
    '      shard5: ${{ steps.parts.outputs.shard5 }}\n',
    ''
  );
  five = edit(
    five,
    TEST,
    " && needs.test-shards-pr.outputs.shard5 == 'passed'",
    ''
  );
  five = edit(five, QUEUE_PROOF, "  'Unit test shard (5)': ['Test'],\n", '');
  five = edit(five, RECEIPTS, '4, 5]', '4]');
  const outside = Object.keys(places(5));
  assert.deepEqual(
    compare(five, real.next, parse).problems,
    outside.map((path) => `${path} does not match 5 unit test shards`)
  );
  for (const path of outside) {
    const one = { ...five, ...places(5), [path]: places(6)[path] };
    assert.equal(compare(one, real.next, parse).problems.length, 1);
  }
  five = { ...five, ...places(5) };
  assert.deepEqual(compare(five, real.next, parse).problems, []);
});

const verdictNeeds =
  'needs: [plan, changes, check-ci, root-script-tests, test-shards-pr, build]';
for (const [reason, path, from, to, expected] of [
  [
    'a dropped need',
    TEST,
    verdictNeeds,
    verdictNeeds.replace(', build', ''),
    /queue-verdict no longer waits/u,
  ],
  [
    'a verdict that always passes',
    TEST,
    "${{ needs.plan.result == 'success' &&",
    "${{ true || needs.plan.result == 'success' &&",
    /another `env.PASSED`/u,
  ],
  [
    'a verdict without the root tests',
    TEST,
    "needs.root-script-tests.result == 'success' && ",
    '',
    /another `env.PASSED`/u,
  ],
  [
    'a verdict without one shard',
    TEST,
    " && needs.test-shards-pr.outputs.shard5 == 'passed'",
    '',
    /another `env.PASSED`/u,
  ],
  [
    'a verdict command that is gone',
    TEST,
    '          if [ "$PASSED" != true ]; then',
    '          if false; then',
    /queue-verdict step .* lost a command/u,
  ],
  [
    'another verdict condition',
    TEST,
    "    if: ${{ always() && (github.event_name == 'merge_group'",
    "    if: ${{ (github.event_name == 'merge_group'",
    /queue-verdict has another `if`/u,
  ],
  [
    'continue-on-error on a judged job',
    TEST,
    '    name: Root script tests (24)',
    '    name: Root script tests (24)\n    continue-on-error: true',
    /root-script-tests hides its failure/u,
  ],
  [
    'continue-on-error on a judged step',
    TEST,
    '      - name: Install dependencies',
    '      - name: Install dependencies\n        continue-on-error: true',
    /hides a failure of "Install dependencies"/u,
  ],
  [
    'a renamed step',
    TEST,
    '      - name: Require root script tests',
    '      - name: Require root tests',
    /"Require root script tests" is missing/u,
  ],
  [
    'a step renamed together with its proof',
    TEST,
    '      - name: Run root script shard',
    '      - name: Run root tests',
    /"Run root script shard" is missing/u,
  ],
  [
    'a skipped guard step',
    TEST,
    '      - name: Require root script tests',
    '      - name: Require root script tests\n        if: false',
    /"Require root script tests" has another `if`/u,
  ],
  [
    'a renamed job',
    TEST,
    '    name: Unit Tests (24)',
    '    name: Unit Tests',
    /job build has another `name`/u,
  ],
  [
    'fewer shards than the plan',
    TEST,
    "MACHINES: '6'",
    "MACHINES: '4'",
    /does not match 4 unit test shards/u,
  ],
  [
    'an unreadable number of shards',
    TEST,
    "MACHINES: '6'",
    "MACHINES: '0'",
    /no readable number of shards/u,
  ],
  [
    'a judged job that is gone',
    TEST,
    '  coverage-result:',
    '  coverage-summary:',
    /job coverage-result is missing/u,
  ],
  [
    'write access of a judged job',
    TEST,
    '    permissions: {}\n    timeout-minutes: 2',
    '    permissions: write-all\n    timeout-minutes: 2',
    /queue-verdict has write access/u,
  ],
  [
    'fewer root shards',
    TEST,
    'shard: [0, 1, 2, 3]',
    'shard: [0, 1]',
    /root-script-shards has another matrix/u,
  ],
  [
    'an early successful exit',
    TEST,
    '          test "$TEST_RESULT" = success\n          node',
    '          exit 0\n          test "$TEST_RESULT" = success\n          node',
    /can hide a failure/u,
  ],
  [
    'another test command',
    TEST,
    'command: node scripts/ci/run-test-shard.js',
    'command: echo scripts/ci/run-test-shard.js',
    /another `with.command`/u,
  ],
  [
    'a lost queue trigger',
    TEST,
    '  merge_group:\n    types: [checks_requested]\n',
    '',
    /lost a trigger/u,
  ],
  [
    'another default shell',
    TEST,
    'permissions:\n  contents: read\n\n',
    "permissions:\n  contents: read\n\ndefaults:\n  run:\n    shell: 'true {0}'\n\n",
    /another `defaults`/u,
  ],
  [
    'a step that changes the environment of a judging step',
    TEST,
    '      - name: Require root script tests',
    '      - name: Prepare\n        run: echo "BASH_ENV=/tmp/x" >> "$GITHUB_ENV"\n      - name: Require root script tests',
    /"Prepare" can change what a later judging step runs/u,
  ],
  [
    'a step that replaces the checkout of a judging step',
    TEST,
    '      - name: Run root script shard',
    '      - name: Other files\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n        with: { ref: main }\n      - name: Run root script shard',
    /"Other files" can change what a later judging step runs/u,
  ],
  [
    'a judging step that changes the path of later steps',
    TEST,
    '          test "$TEST_RESULT" = success\n          node',
    '          test "$TEST_RESULT" = success\n          echo /tmp/x >> "$GITHUB_PATH"\n          node',
    /can change what a later step runs/u,
  ],
  [
    'a shell variable on a judging step',
    TEST,
    '      - name: Require root script tests\n        env:',
    '      - name: Require root script tests\n        env:\n          BASH_ENV: /tmp/x',
    /adds `env.BASH_ENV`, which can change its command/u,
  ],
  [
    'a shell variable on a judged job',
    TEST,
    '    name: Unit Tests (24)',
    '    name: Unit Tests (24)\n    env: { NODE_OPTIONS: --require=/tmp/x }',
    /job build changes `env.NODE_OPTIONS`/u,
  ],
  [
    'write access of a new job',
    TEST,
    '  cache-gate:',
    '  other:\n    runs-on: ubuntu-latest\n    permissions: { checks: write }\n    steps: [{ run: echo }]\n  cache-gate:',
    /job other has write access/u,
  ],
  [
    'a second verdict name',
    TEST,
    '  cache-gate:\n    name: Classify signed Turbo cache trust',
    "  cache-gate:\n    name: 'Queue verdict: Test'",
    /uses the name of a verdict/u,
  ],
  [
    'a proof without one test',
    QUEUE_PROOF,
    "  'Root script tests (24)': ['Require all root script shards from one plan'],\n",
    '',
    /requires other jobs or steps/u,
  ],
  [
    'a proof without one shard',
    QUEUE_PROOF,
    "  'Unit test shard (5)': ['Test'],\n",
    '',
    /does not match 6/u,
  ],
  ['receipts without one shard', RECEIPTS, '4, 5]', '4]', /does not match 6/u],
])
  test(`refuses ${reason}`, () => {
    const { problems } = compare(
      edit(real.next, path, from, to),
      real.next,
      parse
    );
    assert.match(problems.join('\n'), expected);
  });

for (const [reason, path, from, to, expected] of [
  [
    'a Types verdict without the compiler',
    TYPES,
    " && needs.type-check-pr.outputs.compile == 'success'",
    '',
    /another `env.PASSED`/u,
  ],
  [
    'Types without the compile outcome',
    TYPES,
    '      compile: ${{ steps.compile.outcome }}',
    '      compile: success',
    /type-check-pr lost a value of `outputs`/u,
  ],
  [
    'a hidden compiler failure',
    TYPES,
    '      - name: Run type check',
    '      - name: Run type check\n        continue-on-error: true',
    /another `continue-on-error`/u,
  ],
  [
    'a plan that is always certain',
    PLAN,
    "${{ steps.select.outputs.uncertain || 'true' }}",
    'false',
    /job plan lost a value of `outputs`/u,
  ],
  [
    'a plan that checks out with another action',
    PLAN,
    'uses: actions/checkout@',
    'uses: other/checkout@',
    /uses another action/u,
  ],
  [
    'a plan without the landing check',
    PLAN,
    '[[ "$CREATED" == true',
    '[[ true == true',
    /step "landing" lost a command/u,
  ],
  [
    'a comparison without one step',
    COMPARISON,
    "      'Setup bun',\n",
    '',
    /requires other steps/u,
  ],
  [
    'an audit without one check',
    AUDIT,
    "'Wrong queue base'",
    "''",
    /lost the check "Wrong queue base"/u,
  ],
  [
    'an audit that hides its failure',
    AUDIT,
    '    timeout-minutes: 14',
    '    timeout-minutes: 14\n    continue-on-error: true',
    /changes more than its script/u,
  ],
  [
    'a proof workflow with write access',
    PROOF,
    '  contents: read',
    '  contents: write',
    /another `permissions`/u,
  ],
  [
    'a proof workflow with another trigger',
    PROOF,
    '  workflow_dispatch:',
    '  pull_request:\n  workflow_dispatch:',
    /another `on`/u,
  ],
])
  test(`refuses ${reason}`, () => {
    const { problems } = compare(edit(live, path, from, to), live, parse);
    assert.match(problems.join('\n'), expected);
  });

test('refuses the steps of main in another order', () => {
  const workflow = parse(live[TYPES]);
  const { steps } = workflow.jobs['type-check'];
  const run = steps.findIndex((step) => step.name === 'Run type check');
  const moved = structuredClone(workflow);
  moved.jobs['type-check'].steps.unshift(
    ...moved.jobs['type-check'].steps.splice(run, 1)
  );
  const doubled = structuredClone(workflow);
  doubled.jobs['type-check'].steps.push(steps[0]);
  for (const next of [moved, doubled])
    assert.match(
      compare(
        { ...live, [TYPES]: JSON.stringify(next) },
        live,
        parse
      ).problems.join('\n'),
      /job type-check repeats its steps or runs them in another order/u
    );
});

test('names what no rule reads', () => {
  for (const [from, to, expected] of [
    [
      '      - name: Require root script tests',
      '      - name: Look\n        run: echo\n      - name: Require root script tests',
      /adds "Look" before a judging step/u,
    ],
    [
      '    name: Unit Tests (24)',
      '    name: Unit Tests (24)\n    services: {}',
      /job build has another `services`/u,
    ],
    [
      '      - name: Require root script tests',
      '      - name: Require root script tests\n        timeout-minutes: 1',
      /"Require root script tests" has another `timeout-minutes`/u,
    ],
    [
      '  cache-gate:',
      '  other:\n    runs-on: ubuntu-latest\n    steps: [{ run: echo }]\n  cache-gate:',
      /job other is new. No verdict waits for it/u,
    ],
  ]) {
    const { problems, notices } = compare(
      edit(real.next, TEST, from, to),
      real.next,
      parse
    );
    assert.deepEqual(problems, []);
    assert.match(notices.join('\n'), expected);
  }
  const pin = `actions/checkout@${'a'.repeat(40)}`;
  const old = /actions\/checkout@[a-f0-9]{40}/u.exec(live[PLAN])[0];
  assert.match(
    compare(edit(live, PLAN, old, pin), live, parse).notices.join('\n'),
    new RegExp(`uses ${pin} instead of ${old}`, 'u')
  );
});

// A seventh or a dropped shard must not survive next to an unchanged number.
test('the public runner takes every shard number from one constant', () => {
  const path = 'scripts/ci/public-test-shard.js';
  const [all, number] = /const UNIT_SHARDS = (\d);/u.exec(live[path]);
  assert.equal(number, '6');
  assert.equal(live[path].split('UNIT_SHARDS').length, 6);
  const rest = live[path].replace(all, '');
  assert.doesNotMatch(rest, new RegExp(`\\b${number}\\b`, 'u'));
  for (const other of ['5', '7']) {
    const next = edit(live, path, all, `const UNIT_SHARDS = ${other};`);
    assert.match(
      compare(
        { ...next, [TEST]: `${live[TEST]}\n` },
        live,
        parse
      ).problems.join(),
      /public-test-shard\.js does not match 6/u
    );
  }
});

test('refuses a checking file together with a file it judges', () => {
  for (const checking of CHECKING) {
    const next = {
      ...live,
      [checking]: `${live[checking]}\n`,
      [PLAN]: `${live[PLAN]}\n`,
    };
    assert.match(
      compare(next, live, parse).problems.join(),
      /Split the pull request/u
    );
  }
});

test('accepts a harmless change of each protected file', () => {
  for (const path of PROTECTED) {
    const { changed, problems, notices } = compare(
      { ...live, [path]: `${live[path]}\n` },
      live,
      parse
    );
    assert.deepEqual([path, problems], [path, []]);
    assert.deepEqual(changed, [path]);
    assert.equal(
      /independent reader has to compare it/u.test(notices.join()),
      CHECKING.includes(path)
    );
  }
  assert.match(
    compare(live, live, parse).problems.join(),
    /No protected file/u
  );
  const removed = { ...live, [PLAN]: null };
  assert.match(
    compare(removed, live, parse).problems.join(),
    /added or removed/u
  );
  assert.equal(new Set(PROTECTED).size, DECIDING.length + CHECKING.length);
});

test('the proof runs on main only, without secrets or write access', () => {
  const workflow = readWorkflow('queue-workflow-proof.yaml', { raw: true });
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(workflow.permissions, {
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.deepEqual(Object.keys(workflow.jobs), ['proof']);
  const { proof } = workflow.jobs;
  assert.equal(
    proof.if,
    "github.ref == 'refs/heads/main' && github.run_attempt == 1"
  );
  assert.equal(proof.permissions, undefined);
  assert.equal(proof.steps[0].with.ref, '${{ github.sha }}');
  assert.equal(proof.steps[0].with['persist-credentials'], false);
  assert.ok(proof.steps.every((step) => !step['continue-on-error']));
  assert.doesNotMatch(live[PROOF], /secrets\./u);
  assert.equal(
    workflow['run-name'],
    'Queue workflow proof: #${{ inputs.pull_request }} ${{ inputs.head }}'
  );
  const { inputs } = workflow.on.workflow_dispatch;
  assert.deepEqual(Object.keys(inputs), [
    'pull_request',
    'head',
    'reader',
    'reading',
  ]);
  assert.ok(Object.values(inputs).every((input) => input.required === true));
  assert.equal(proof.steps[1].env.READER, '${{ inputs.reader }}');
  assert.equal(proof.steps[1].env.READING, '${{ inputs.reading }}');
});

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  coneIncludes,
  scriptEntries,
  sparseClosureGaps,
  sparseIncludes,
  sparsePatterns,
  workflowJobs,
} from './sparse-checkout-closure.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORKFLOWS = join(ROOT, '.github/workflows');
const PUBLISH = 'web-vinext-families-publish.yaml';
const SHA = 'a'.repeat(40);

// Reached only from a CLI main block that the job never runs: the job
// imports affected-gate.mjs as a library through its test.
const UNREACHED = new Set([
  'pr-checks.yaml blast-radius scripts/ci/main-supersession.mjs',
  // No import of build.mjs itself. It is text that build.mjs hands to Bun, which
  // runs it in the folder of Lumen's own source. The build fetches that source at
  // a pinned commit, so this checkout never holds the file.
  'desktop-native-beta.yaml windows unresolved scripts/desktop-targets/beta/build.mjs -> ./src/desktop/windows-runtime.ts',
  'desktop-native-beta.yaml linux unresolved scripts/desktop-targets/beta/build.mjs -> ./src/desktop/windows-runtime.ts',
]);

function workflow(name) {
  return readFileSync(join(WORKFLOWS, name), 'utf8');
}

function sparseCopy(patterns) {
  const dir = mkdtempSync(join(tmpdir(), 'sparse-closure-'));
  const tracked = execFileSync('git', ['ls-files', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  }).split('\0');
  for (const file of tracked.filter(Boolean)) {
    if (!sparseIncludes(patterns, file)) continue;
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    copyFileSync(join(ROOT, file), join(dir, file));
  }
  return dir;
}

test('script entries skip flags and parse hostile text in linear time', () => {
  assert.deepEqual(
    scriptEntries(
      'run: node --max-old-space-size=4096 --test ./scripts/ci/a.mjs && bun run -b scripts/b.ts; node -- scripts/c.mjs'
    ),
    ['scripts/ci/a.mjs', 'scripts/b.ts', 'scripts/c.mjs']
  );
  assert.deepEqual(
    scriptEntries(
      `run: "node scripts/d.mjs"\nrun: 'bun run scripts/e.ts'\nnode scripts/f.js&&node scripts/g.js $(node scripts/h.mjs)\nnode --eval=0&&bun run scripts/i.ts\nnode ---x scripts/j.js`
    ),
    [
      'scripts/d.mjs',
      'scripts/e.ts',
      'scripts/f.js',
      'scripts/g.js',
      'scripts/h.mjs',
      'scripts/i.ts',
      'scripts/j.js',
    ]
  );
  // A whole-text regular expression took exponential or quadratic time on
  // these: a dash that could open a flag or belong to its name, long flag runs with no script, and flag values that restarted
  // the scan. A child process bounds a regression that would hang the runner.
  const module = new URL('./sparse-checkout-closure.mjs', import.meta.url).href;
  const run = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { scriptEntries } = await import(${JSON.stringify(module)});
      const hostile = [
        'node ' + '--\\t-'.repeat(5000),
        'node ' + '-a '.repeat(20000),
        'node ' + '-a=node '.repeat(20000),
        'node ' + '-a=;node '.repeat(60000),
        'node ' + '-a=(node '.repeat(60000),
      ];
      for (const text of hostile) {
        if (scriptEntries(text).length) process.exit(2);
      }`,
    ],
    { encoding: 'utf8', timeout: 5000 }
  );
  assert.equal(run.error, undefined, 'hostile inputs took over 5 s');
  assert.equal(run.status, 0, run.stderr);
});

test('non-cone sparse patterns follow anchoring, globs and negation', () => {
  const patterns = [
    '/apps/*/package.json',
    'scripts/ci',
    'turbo.json',
    '!scripts/ci/x.mjs',
  ];
  assert.ok(sparseIncludes(patterns, 'apps/web/package.json'));
  assert.ok(!sparseIncludes(patterns, 'apps/web/src/package.json'));
  assert.ok(sparseIncludes(patterns, 'scripts/ci/y.mjs'));
  assert.ok(!sparseIncludes(patterns, 'scripts/cix/y.mjs'));
  assert.ok(sparseIncludes(patterns, 'packages/a/turbo.json'));
  assert.ok(!sparseIncludes(patterns, 'scripts/ci/x.mjs'));
  assert.ok(!sparseIncludes(patterns, 'scripts/active-app-mounts.mjs'));
});

test('cone patterns add the root and the files in parent folders', () => {
  const patterns = ['scripts/ci/lib', '/packages/a/'];
  assert.ok(coneIncludes(patterns, 'package.json'));
  assert.ok(coneIncludes(patterns, 'scripts/x.mjs'));
  assert.ok(coneIncludes(patterns, 'scripts/ci/x.mjs'));
  assert.ok(coneIncludes(patterns, 'scripts/ci/lib/deep/x.mjs'));
  assert.ok(coneIncludes(patterns, 'packages/a/src/x.ts'));
  assert.ok(!coneIncludes(patterns, 'scripts/ci/library/x.mjs'));
  assert.ok(!coneIncludes(patterns, 'packages/b/x.ts'));
});

/** A repository where scripts/ci/run.mjs imports scripts/lib/dep.mjs. */
function smallRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'sparse-closure-repo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of [
    ['scripts/ci/run.mjs', "import '../lib/dep.mjs';\n"],
    ['scripts/lib/dep.mjs', ''],
    ['scripts/top.mjs', ''],
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  }
  return root;
}

const job = (...steps) =>
  ['jobs:', '  check:', '    steps:', ...steps.flat(), ''].join('\n');
const checkout = (...options) => [
  '      - uses: actions/checkout@v5',
  '        with:',
  '          persist-credentials: false',
  ...options.map((line) => `          ${line}`),
];
const NON_CONE = 'sparse-checkout-cone-mode: false';
const RUN = '      - run: node scripts/ci/run.mjs';
const DEP_GAP = [
  { job: 'check', entry: 'scripts/ci/run.mjs', file: 'scripts/lib/dep.mjs' },
];

test('a one-line sparse checkout is checked in both modes', (t) => {
  const root = smallRepo(t);
  for (const value of ['scripts/ci', "'scripts/ci'", 'scripts/ci # gate']) {
    const line = `sparse-checkout: ${value}`;
    assert.deepEqual(
      sparseClosureGaps(root, job(checkout(line, NON_CONE), RUN)),
      DEP_GAP
    );
    assert.deepEqual(
      sparseClosureGaps(root, job(checkout(line), RUN)),
      DEP_GAP
    );
  }
  assert.deepEqual(
    sparseClosureGaps(root, job(checkout('sparse-checkout: scripts'), RUN)),
    []
  );
  // Only the folder rules bring scripts/top.mjs along with scripts/ci.
  const top = '      - run: node scripts/top.mjs';
  const line = 'sparse-checkout: scripts/ci';
  assert.deepEqual(sparseClosureGaps(root, job(checkout(line), top)), []);
  assert.equal(
    sparseClosureGaps(root, job(checkout(line, NON_CONE), top)).length,
    1
  );
});

test('a value on the next line or in braces is checked', (t) => {
  const root = smallRepo(t);
  const braces = (...lines) => [
    '      - uses: actions/checkout@v5',
    ...lines.map((line) => `        ${line}`),
  ];
  for (const [folder, expected] of [
    ['scripts/ci', DEP_GAP],
    ['scripts', []],
  ]) {
    for (const step of [
      checkout('sparse-checkout:', `  ${folder}`, NON_CONE),
      checkout('sparse-checkout: # gate', '  # why', `  '${folder}'`),
      braces(`with: { sparse-checkout: ${folder}, ${NON_CONE} }`),
      braces(`with: {"sparse-checkout": '${folder}'}`, 'env:', '  A: b'),
      braces(
        'with:',
        '  {',
        '    ref: "${{ github.sha }}", # the tested commit',
        `    sparse-checkout: ${folder}`,
        '  }'
      ),
    ]) {
      assert.deepEqual(
        sparseClosureGaps(root, job(step, RUN)),
        expected,
        step.join('\n')
      );
    }
  }
  assert.deepEqual(
    sparseClosureGaps(root, job(braces('with: { fetch-depth: 0 }'), RUN)),
    []
  );
});

const ALL = checkout('sparse-checkout: |', '  scripts', NON_CONE);
const PART = checkout('sparse-checkout: |', '  scripts/ci', NON_CONE);
const FULL = checkout();
const inOther = (step) => [...step, '          path: other'];

test('a full checkout does not cancel a sparse one in its folder', (t) => {
  const root = smallRepo(t);
  const gapsOf = (...steps) => sparseClosureGaps(root, job(...steps));
  assert.deepEqual(gapsOf(FULL, PART, RUN), DEP_GAP);
  assert.deepEqual(gapsOf(PART, FULL, RUN), DEP_GAP);
  assert.deepEqual(gapsOf(FULL, RUN, PART), []);
  // A later sparse checkout replaces the earlier one.
  assert.deepEqual(gapsOf(ALL, RUN, PART), []);
  assert.deepEqual(gapsOf(ALL, PART, RUN), DEP_GAP);
  assert.deepEqual(gapsOf(PART, ALL, RUN), []);
  // Nothing is there before the first checkout.
  assert.equal(gapsOf(RUN, ALL).length, 2);
});

test('a script is judged by the checkout in the folder it runs from', (t) => {
  const root = smallRepo(t);
  const gapsOf = (...steps) => sparseClosureGaps(root, job(...steps));
  // A checkout in another folder does not fill a gap in the root.
  assert.deepEqual(gapsOf(PART, inOther(FULL), RUN), DEP_GAP);
  assert.deepEqual(gapsOf(inOther(FULL), PART, RUN), DEP_GAP);
  assert.deepEqual(gapsOf(PART, inOther(ALL), RUN), DEP_GAP);
  const foreign = checkout('repository: example/tools', 'path: other');
  assert.deepEqual(gapsOf(PART, foreign, RUN), DEP_GAP);
  // Nor does it open one there.
  assert.deepEqual(gapsOf(ALL, inOther(PART), RUN), []);
  assert.deepEqual(gapsOf(FULL, inOther(PART), RUN), []);

  for (const folder of [
    'other',
    "'./other/'",
    '${{ github.workspace }}/other',
  ]) {
    const there = [RUN, `        working-directory: ${folder}`];
    assert.deepEqual(gapsOf(PART, inOther(ALL), there), []);
    assert.deepEqual(gapsOf(ALL, inOther(PART), there), DEP_GAP);
  }
  const defaults = 'defaults:\n  run:\n    working-directory: other\n';
  const text = job(ALL, inOther(PART), RUN);
  assert.deepEqual(sparseClosureGaps(root, `${defaults}${text}`), DEP_GAP);
  const inJob = defaults.replace(/^(?=.)/gmu, '    ');
  assert.deepEqual(
    sparseClosureGaps(root, text.replace(/^(?= {4}steps:)/mu, inJob)),
    DEP_GAP
  );
});

test('a sparse checkout with a condition does not replace an earlier one', (t) => {
  const root = smallRepo(t);
  const gapsOf = (...steps) => sparseClosureGaps(root, job(...steps));
  const onPush = (step) => [...step, "        if: github.event_name == 'push'"];
  assert.deepEqual(gapsOf(PART, onPush(ALL), RUN), DEP_GAP);
  assert.deepEqual(gapsOf(ALL, onPush(PART), RUN), DEP_GAP);
  assert.deepEqual(gapsOf(FULL, onPush(PART), RUN), DEP_GAP);
  assert.deepEqual(gapsOf(onPush(PART), onPush(ALL), RUN), DEP_GAP);
  assert.deepEqual(gapsOf(ALL, onPush(ALL), RUN), []);
  // One without a condition replaces them all.
  assert.deepEqual(gapsOf(PART, onPush(PART), ALL, RUN), []);
});

test('a script named outside the steps is judged after the last checkout', (t) => {
  const root = smallRepo(t);
  const env = '    env:\n      GATE: node scripts/ci/run.mjs\n';
  const before = (text) => text.replace(/^(?= {4}steps:)/mu, env);
  for (const place of [before, (text) => `${text}${env}`]) {
    assert.deepEqual(sparseClosureGaps(root, place(job(PART))), DEP_GAP);
    assert.deepEqual(sparseClosureGaps(root, place(job(ALL))), []);
    assert.deepEqual(sparseClosureGaps(root, place(job(ALL, PART))), DEP_GAP);
    assert.deepEqual(sparseClosureGaps(root, place(job(PART, ALL))), []);
  }
});

test('a job whose sparse checkout is not recognised is a gap', (t) => {
  const root = smallRepo(t);
  const steps = (line) => job(ALL, RUN).replace(/^ {4}steps:$/mu, line);
  const unreadable = [
    { job: 'check', entry: 'steps', file: 'unreadable sparse checkout' },
  ];
  const matrix = '    strategy:\n      matrix:\n        steps:\n          - a';
  for (const text of [
    steps('    steps: &gate'),
    steps(`${matrix}\n    steps:`),
    job(
      '      - { uses: actions/checkout@v5, with: { sparse-checkout: scripts } }',
      RUN
    ),
  ]) {
    assert.deepEqual(sparseClosureGaps(root, text), unreadable, text);
  }
  // Neither a comment nor a full checkout is a sparse one.
  assert.deepEqual(
    sparseClosureGaps(root, job(FULL, '      # sparse-checkout: a', RUN)),
    []
  );
});

test('steps are found after a comment and with a dash on its own line', (t) => {
  const root = smallRepo(t);
  const text = job(PART, RUN);
  assert.deepEqual(
    sparseClosureGaps(root, text.replace('steps:', 'steps: # gate')),
    DEP_GAP
  );
  assert.deepEqual(
    sparseClosureGaps(root, text.replaceAll('      - ', '      -\n        ')),
    DEP_GAP
  );
  // The text of a checkout inside a script does not make the step one.
  const script = [
    '      - run: |',
    '          uses: actions/checkout@v5',
    '          node scripts/ci/run.mjs',
  ];
  assert.deepEqual(sparseClosureGaps(root, job(PART, script)), DEP_GAP);
});

test('checkout options are read in linear time', () => {
  const module = new URL('./sparse-checkout-closure.mjs', import.meta.url).href;
  const run = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { sparseClosureGaps } = await import(${JSON.stringify(module)});
      for (const part of ['a:\${{,', "a:',", 'a:",', 'a: ', ', ', '#', ' #\\r', '\${{ ']) {
        const step = '      - uses: actions/checkout@v5\\n        with: {';
        const text = 'jobs:\\n  check:\\n    steps:\\n' + step;
        sparseClosureGaps('.', text + part.repeat(60000));
      }`,
    ],
    { encoding: 'utf8', timeout: 5000 }
  );
  assert.equal(run.error, undefined, 'hostile options took over 5 s');
  assert.equal(run.status, 0, run.stderr);
});

test('a script that is not in the repository is a gap', (t) => {
  const root = smallRepo(t);
  const gone = '      - run: node scripts/ci/gone.mjs';
  assert.deepEqual(
    sparseClosureGaps(
      root,
      job(checkout('sparse-checkout: |', '  scripts', NON_CONE), gone, gone)
    ),
    [
      {
        job: 'check',
        entry: 'scripts/ci/gone.mjs',
        file: 'missing scripts/ci/gone.mjs',
      },
    ]
  );
  // A full checkout may build it first.
  assert.deepEqual(sparseClosureGaps(root, job(checkout(), gone)), []);
});

test('every sparse job checks out the import closure of the scripts it runs', () => {
  const gaps = [];
  for (const name of readdirSync(WORKFLOWS).filter((f) =>
    /\.ya?ml$/u.test(f)
  )) {
    for (const gap of sparseClosureGaps(ROOT, workflow(name))) {
      const key = `${name} ${gap.job} ${gap.file}`;
      if (!UNREACHED.has(key)) gaps.push(`${key} (from ${gap.entry})`);
    }
  }
  assert.deepEqual(gaps, []);
});

test('the publish admission loads and resolves from its sparse checkout alone', (t) => {
  const job = workflowJobs(workflow(PUBLISH)).get('admission');
  const dir = sparseCopy(sparsePatterns(job));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Module-load reads (the Apex activation switch) are invisible to the
  // static scan, so the admission entry is executed against the copy.
  const eventPath = join(dir, 'event.json');
  writeFileSync(
    eventPath,
    JSON.stringify({
      workflow_run: {
        id: 46406266303,
        head_branch: 'production',
        display_title: `Web vinext families ${SHA}`,
      },
    })
  );
  const driver = join(dir, 'admission-driver.mjs');
  writeFileSync(
    driver,
    `import { resolveTriggerAdmission } from './scripts/ci/web-vinext-hosted-publish.mjs';
const gh = ([, path]) => {
  if (path.endsWith('deployment-branch-policies'))
    return { branch_policies: [{ name: 'main', type: 'branch' }] };
  if (path.endsWith('environments/web-vinext-production-publish'))
    return { name: 'web-vinext-production-publish', deployment_branch_policy: { custom_branch_policies: true, protected_branches: false } };
  if (path.endsWith('git/ref/heads/production'))
    return { ref: 'refs/heads/production', object: { type: 'commit', sha: '${SHA}' } };
  throw new Error('unexpected gh path: ' + path);
};
const result = resolveTriggerAdmission(
  { GITHUB_EVENT_NAME: 'workflow_run', GITHUB_EVENT_PATH: process.argv[2], TRIGGER_HEAD_SHA: '${SHA}' },
  gh
);
console.log(JSON.stringify(result));
`
  );
  const run = spawnSync(process.execPath, [driver, eventPath], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout.trim().split('\n').at(-1));
  assert.equal(result.shouldPublish, true);
  assert.equal(result.sha, SHA);
});

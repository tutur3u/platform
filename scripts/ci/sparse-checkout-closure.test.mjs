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
  // these: a dash that could open a flag or belong to its name (CodeQL
  // js/redos), long flag runs with no script, and flag values that restarted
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

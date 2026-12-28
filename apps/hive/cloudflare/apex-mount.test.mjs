import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { affectedResult, buildPlan } from '../../../scripts/ci/ci-plan.mjs';
import { selectProgrammingApps } from '../../../scripts/ci/select-programming-apps.mjs';
import { evaluateExpression } from '../../../scripts/ci/github-expression-test-helper.js';
import { readWorkflow } from '../../../scripts/ci/workflow-yaml-test-helper.js';

const workflow = readWorkflow('hive-cloudflare.yaml', { raw: true });
const job = workflow.jobs['hive-cutover-artifact'];

const checker = fileURLToPath(
  new URL('./apex-mount.check.ts', import.meta.url)
);

test('hive apex mount contract', () => {
  const result = spawnSync('bun', [checker], { encoding: 'utf8' });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /executed 6/);
});

test('Hive qualification refuses foreign or fixture public inputs before installation', () => {
  const index = job.steps.findIndex(
    (step) => step.name === 'Require production public inputs'
  );
  const install = job.steps.findIndex((step) =>
    step.run?.startsWith('bun install')
  );
  assert.ok(index >= 0 && index < install);
  assert.equal(job.steps[index].env, undefined);
  const guard = job.steps[index].run;
  const placeholder = 'sb_publishable_hive_ci_placeholder';
  const trusted = {
    NEXT_PUBLIC_SUPABASE_URL: 'https://nzamlzqfdwaaxdefwraj.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
  };
  for (const [overrides, expected] of [
    [{}, 0],
    [{ NEXT_PUBLIC_SUPABASE_URL: '' }, 1],
    [{ NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' }, 1],
    [{ NEXT_PUBLIC_SUPABASE_URL: 'https://hive-ci.supabase.invalid' }, 1],
    [{ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '' }, 1],
    [{ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: placeholder }, 1],
    [{ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'wrong-kind' }, 1],
    [{ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' }, 1],
    [{ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_bad!' }, 1],
  ]) {
    const result = spawnSync('bash', ['--norc', '-e', '-c', guard], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...trusted, ...overrides },
    });
    assert.equal(result.status, expected);
    const output = result.stdout + result.stderr;
    assert.doesNotMatch(output, /sb_publishable_|wrong-kind/);
  }
});

test('only an admitted push or dispatch on main qualifies Hive', () => {
  const main = 'refs/heads/main';
  for (const [event, ref, admitted] of [
    ['push', main, true],
    ['workflow_dispatch', main, true],
    ['push', 'refs/heads/feature', false],
    ['workflow_dispatch', 'refs/heads/feature', false],
    ['push', 'refs/tags/main', false],
    ['pull_request', main, false],
    ['workflow_run', main, false],
    ['schedule', main, false],
  ]) {
    const scope = {
      github: {
        ref,
        event_name: event,
        event: { pull_request: { labels: [{ name: 'ready-for-ci' }] } },
      },
      needs: {
        'check-ci': { result: 'success', outputs: { should_run: 'true' } },
        'affected-gate': { result: 'skipped', outputs: { run: 'true' } },
      },
    };
    assert.equal(evaluateExpression(job.if, scope), admitted, event);
    scope.needs['check-ci'].outputs.should_run = 'false';
    assert.equal(evaluateExpression(job.if, scope), false);
    scope.needs['check-ci'] = {
      result: 'failure',
      outputs: { should_run: 'true' },
    };
    assert.equal(evaluateExpression(job.if, scope), false);
  }
});

test('Hive strips references before runtime and checks restored bytes before upload', () => {
  assert.equal(workflow.defaults, undefined);
  assert.equal(workflow.env, undefined);
  assert.equal(job.defaults, undefined);
  assert.equal(job.env.VITE_HIVE_NATIVE_PROFILE, 'production');
  assert.equal(job.env.TUTURUUU_NOINDEX, '0');
  const strip = 'scripts/ci/strip-server-source-maps.sh';
  assert.equal(workflow.jobs.native.with['strip-server-source-maps'], true);
  assert.ok(workflow.on.push.paths.includes(strip));
  assert.ok(!workflow.on.pull_request.paths.includes(strip));
  const plan = buildPlan({
    files: [strip],
    graph: { dirs: ['apps/hive'], dependents: new Map() },
  });
  assert.ok(
    selectProgrammingApps(affectedResult(plan), strip).includes('hive')
  );
  const upload = job.steps.findIndex((step) =>
    step.with?.name?.startsWith('hive-cutover-')
  );
  assert.ok(upload > 0);
  const steps = job.steps.slice(0, upload);
  const runs = steps
    .map((step) => step.run ?? step.with?.command ?? '')
    .join('\n');
  const dryCommand =
    'node scripts/ci/cf-dry-worker.mjs --dry-run void "$EMITTED_CONFIG" "$RUNNER_TEMP/hive-restored-dry-run" "$SOURCE_SHA"';
  let cursor = -1;
  for (const command of [
    'bun run build:cloudflare',
    strip + ' apps/hive/dist/server',
    'bun run test:runtime',
    'hive-native-artifact.py seal apps/hive',
    'hive-native-artifact.py pack apps/hive',
    'hive-native-artifact.py restore "$restored"',
    'hive-native-artifact.py verify "$restored"',
    'cmp "$RUNNER_TEMP/hive-native-artifact.json" "$RUNNER_TEMP/hive-restored.json"',
    'hive-native-artifact.py config "$restored"',
    dryCommand,
  ]) {
    const index = runs.indexOf(command);
    assert.ok(index > cursor, command);
    cursor = index;
  }
  const restored = steps.find((step) => step.id === 'restored');
  assert.match(restored.run, /hive-native-artifact\.py config "\$restored"/u);
  const dryRun = steps.find((step) => step.run?.includes(dryCommand));
  assert.equal(
    dryRun.env.EMITTED_CONFIG,
    '${{ steps.restored.outputs.config }}'
  );
  assert.equal(job['continue-on-error'], undefined);
  for (const step of job.steps) {
    const diagnostic =
      step.name === 'Record emitted configuration receipt' ||
      step.name === 'Upload emitted configuration receipt';
    assert.equal(step.shell, undefined, step.name);
    assert.equal(step.if, diagnostic ? 'always()' : undefined, step.name);
    assert.equal(step['continue-on-error'], undefined, step.name);
    for (const name of Object.keys(step.env ?? {})) {
      assert.ok(!Object.hasOwn(job.env, name), name);
    }
  }
});

// Pin the complete job alongside the behavioural checks. Shell control flow,
// inline environment assignments and skipped commands must not evade the
// reviewed sequence. Allow routine updates to pinned action revisions.
test('Hive qualification preserves the reviewed commands and execution policy', () => {
  const policy = JSON.stringify(job, (name, value) => {
    if (name !== 'uses' || value.startsWith('./')) return value;
    assert.match(value, /@[0-9a-f]{40}$/u);
    return value.replace(/@[0-9a-f]{40}$/u, '@pinned');
  });
  assert.equal(
    createHash('sha256').update(policy).digest('hex'),
    '50698b8a4238f9ff66aa0c996fb8ea78c608eb57ade277366e7539fcb7177a8a'
  );
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { evaluateExpression } = require('./github-expression-test-helper');

for (const [file, project, effects] of [
  ['discord-modal-deploy.yml', 'discord-modal', ['Deploy app']],
  [
    'supabase-production.yaml',
    'database',
    [
      'Deploy migrations to production',
      'Sync AI provider login role passwords',
      'Record successful production migration marker',
    ],
  ],
]) {
  test(`${project} requires a fresh production lease per effect`, () => {
    const job = readWorkflow(file, { raw: true }).jobs.deploy;
    assert.equal(job.permissions['id-token'], 'write');
    const steps = job.steps;
    const guard = steps.findIndex(
      (s) => s.name === 'Require coordinated main source'
    );
    const begin = steps.findIndex((s) => s.id === 'coordinator');
    assert.ok(guard >= 0 && guard < begin);
    assert.match(steps[guard].run, /test "\$TARGET" = "\$GITHUB_SHA"/);
    assert.match(steps[guard].run, /test "\$MODE" = enforce/);
    const phases = steps.filter(
      (s) => s.uses === './.github/actions/deploy-coordinator'
    );
    assert.deepEqual(
      phases.map((s) => s.with.phase),
      ['begin', ...effects.map(() => 'check'), 'finish']
    );
    for (const phase of phases) {
      assert.equal(phase.with.mode, 'enforce');
      assert.equal(phase.with.project, project);
      assert.equal(phase.with.environment, 'production');
      assert.equal(phase.with.origin, 'https://deploy.tuturuuu.com');
      assert.ok(!phase['continue-on-error']);
    }
    assert.match(phases.at(-1).if, /always\(\)/);
    for (const name of effects) {
      const i = steps.findIndex((s) => s.name === name);
      assert.ok(i > begin && i < steps.indexOf(phases.at(-1)));
      assert.equal(steps[i - 1].with.phase, 'check');
      assert.equal(steps[i - 1].if, steps[i].if);
      for (const publish of ['', 'false', 'true']) {
        const scope = {
          steps: {
            coordinator: { outputs: { publish } },
            trigger: { outputs: { trusted: 'true' } },
            migration_diff: {
              outputs: { has_migrations: 'true', sync_requested: 'true' },
            },
          },
        };
        assert.equal(
          evaluateExpression(steps[i].if, scope),
          publish === 'true'
        );
      }
    }
  });
}

test('composite exposes only explicit production grants', () => {
  const action = readWorkflow('../actions/deploy-coordinator/action.yml', {
    raw: true,
  });
  const { renderTemplate } = require('./github-expression-test-helper');
  for (const project of [
    'database',
    'discord-modal',
    'desktop-beta',
    'legacy-fixture',
  ]) {
    for (const publish of [undefined, '', 'false', 'unknown', 'true']) {
      const result = renderTemplate(action.outputs.publish.value, {
        inputs: { project, mode: 'enforce', environment: 'production' },
        steps: { begin: { outputs: publish === undefined ? {} : { publish } } },
      });
      assert.equal(result, publish === 'true' ? 'true' : 'false');
    }
  }
});

test('a database write on main runs only behind the pending SQL guard', () => {
  const { jobs } = readWorkflow('supabase-production.yaml', { raw: true });
  const { steps } = jobs.deploy;
  const begin = steps.findIndex((s) => s.id === 'coordinator');
  const guard = steps.findIndex(
    (s) => s.name === 'Require coordinated main source'
  );
  assert.ok(guard >= 0);
  assert.equal(begin, guard + 2);
  const hold = steps[guard + 1];
  assert.equal(hold.name, 'Refuse destructive or edited migration SQL');
  assert.equal(hold.shell, 'bash');
  assert.equal(
    hold.if,
    "steps.migration_diff.outputs.has_migrations != 'false' || steps.migration_diff.outputs.sync_requested == 'true'"
  );
  assert.ok(!hold['continue-on-error']);
  assert.match(hold.run, /^set -euo pipefail\n/);
  // Password sync has no main producer contract: it stops before the guard.
  assert.match(
    hold.run,
    /if \[ "\$SYNC_REQUESTED" = "true" \]; then\n\s+echo "::error::[^"\n]*Do not replay\."\n\s+exit 1\nfi\n/
  );
  assert.match(
    hold.run,
    /GITHUB_OUTPUT="\$GUARD_OUTPUT" node scripts\/ci\/production-migration-sql-guard\.mjs\ntest "\$\(sed -n 's\/\^has_migrations=\/\/p' "\$GUARD_OUTPUT"\)" = true\s*$/
  );
  assert.equal(
    hold.env.TARGET_SHA,
    '${{ needs.evaluate-prerequisites.outputs.target_sha }}'
  );
  assert.equal(
    hold.env.BASE_SHA,
    '${{ needs.evaluate-prerequisites.outputs.base_sha }}'
  );
  assert.ok(!jobs.deploy['continue-on-error']);
  const writers = steps
    .slice(begin)
    .filter(
      (step) =>
        step.id === 'coordinator' ||
        step.name === 'Setup Supabase CLI' ||
        step.with?.phase === 'check' ||
        step.name === 'Deploy migrations to production' ||
        step.id === 'sync_ai_provider_passwords' ||
        step.name === 'Record successful production migration marker'
    );
  assert.equal(writers.length, 8);
  for (const step of writers) {
    assert.doesNotMatch(step.if, /always\(|failure\(|cancelled\(/);
  }
  const values = [undefined, null, '', 'false', 'FALSE', 'true', 'TRUE', 'x'];
  for (const has_migrations of values) {
    for (const sync_requested of values) {
      const outputs = {};
      if (has_migrations !== undefined) outputs.has_migrations = has_migrations;
      if (sync_requested !== undefined) outputs.sync_requested = sync_requested;
      const scope = {
        steps: {
          migration_diff: { outputs },
          coordinator: { outputs: { publish: 'true' } },
        },
      };
      const blocked = evaluateExpression(hold.if, scope);
      assert.equal(
        blocked,
        has_migrations?.toLowerCase() !== 'false' ||
          sync_requested?.toLowerCase() === 'true'
      );
      for (const step of writers) {
        if (evaluateExpression(step.if, scope))
          assert.equal(blocked, true, step.name);
      }
    }
  }
  assert.match(jobs['list-versions'].if, /inputs.list_only == true/);
});

test('legacy migration-only operation stops before checkout', () => {
  const { steps } = readWorkflow('supabase-production-migration-only.yaml', {
    raw: true,
  }).jobs.migrate;
  assert.match(steps[0].run, /exit 1\s*$/);
  assert.ok(!steps[0].if && !steps[0]['continue-on-error']);
  assert.ok(steps.slice(1).every((step) => !step.if));
});

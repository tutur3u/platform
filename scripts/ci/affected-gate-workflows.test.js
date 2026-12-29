const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const repoRoot = path.resolve(__dirname, '../..');
const workflows = readAllWorkflows(undefined, { raw: true });
const gated = Object.entries(workflows).filter(([, workflow]) =>
  Object.hasOwn(workflow.jobs ?? {}, 'affected-gate')
);
const needsOf = (job) => [job.needs ?? []].flat();
const selectsMain = (workflow) =>
  workflow.on?.push?.branches?.includes('main') ?? false;

const scopedCallers = {
  'git-cloudflare.yaml': { app: 'git', jobs: ['build', 'native'] },
  'external-cloudflare.yaml': { app: 'external', jobs: ['build'] },
  'roadmap-cloudflare.yaml': { app: 'roadmap', jobs: ['build'] },
  'rewise-cloudflare.yaml': {
    app: 'rewise',
    jobs: ['cutover-artifact', 'native'],
  },
  'meet-cloudflare.yaml': {
    app: 'meet',
    jobs: ['validate', 'restored-artifact'],
  },
  'web-start-candidate.yaml': { app: 'web', jobs: ['candidate'] },
  'contacts-cloudflare.yaml': { app: 'contacts', jobs: ['native'] },
  'whiteboards-cloudflare.yaml': {
    app: 'whiteboards',
    jobs: ['whiteboards-cutover-artifact', 'native'],
  },
  'contacts-start-candidate.yaml': { app: 'contacts', jobs: ['candidate'] },
};

const admittedPrContext = (run) => ({
  github: {
    event_name: 'pull_request',
    ref: 'refs/pull/1/merge',
    repository: 'tutur3u/platform',
    event: {
      pull_request: {
        draft: false,
        labels: [{ name: 'ready-for-ci' }],
        head: { repo: { full_name: 'tutur3u/platform' } },
      },
    },
  },
  needs: {
    'affected-gate': { result: 'success', outputs: { run } },
    'check-ci': {
      result: 'success',
      outputs: { should_run: 'true', run_checks: 'true' },
    },
    'production-policy': { result: 'skipped', outputs: { allowed: 'false' } },
    validate: { result: 'success' },
  },
});

for (const [file, { app, jobs }] of Object.entries(scopedCallers)) {
  test(`${file}: app qualification skips unrelated changes and runs affected changes`, async () => {
    const { decide } = await import('./affected-gate.mjs');
    const workflow = workflows[file];
    const qualify = (apps) =>
      String(
        decide({
          eventName: 'pull_request',
          apps: app,
          result: { mode: 'affected', apps, reason: 'test dependency closure' },
        }).run
      );
    for (const id of jobs) {
      const condition = workflow.jobs[id].if;
      assert.equal(
        evaluateExpression(
          condition,
          admittedPrContext(qualify(['apps/docs']))
        ),
        false,
        `${id}: unrelated changes must skip`
      );
      const context = admittedPrContext(qualify([`apps/${app}`]));
      assert.equal(
        evaluateExpression(condition, context),
        true,
        `${id}: affected app must run`
      );
      context.github.event.pull_request.labels = [];
      assert.equal(
        evaluateExpression(condition, context),
        false,
        `${id}: readiness remains required`
      );
    }
    assert.equal(
      workflow.jobs['affected-gate']?.steps.find((s) => s.id === 'app').with
        .app,
      app
    );
  });
}

test('manual and production-only jobs retain their event and ref boundaries', () => {
  const dispatch = admittedPrContext('true');
  dispatch.github.event_name = 'workflow_dispatch';
  // Rewise restored-bytes qualification runs on dispatch and on every
  // affected main push, but never on an unaffected or unlabeled change.
  const rewise = workflows['rewise-cloudflare.yaml'].jobs.native.if;
  assert.equal(evaluateExpression(rewise, dispatch), true);
  const mainPush = admittedPrContext('true');
  mainPush.github.event_name = 'push';
  mainPush.github.ref = 'refs/heads/main';
  assert.equal(evaluateExpression(rewise, mainPush), true);
  assert.equal(evaluateExpression(rewise, admittedPrContext('false')), false);
  const unlabeled = admittedPrContext('true');
  unlabeled.github.event.pull_request.labels = [];
  assert.equal(evaluateExpression(rewise, unlabeled), false);

  const production = admittedPrContext('true');
  production.github.event_name = 'push';
  production.github.ref = 'refs/heads/production';
  const meet = workflows['meet-cloudflare.yaml'].jobs['production-policy'].if;
  assert.equal(evaluateExpression(meet, production), true);
  assert.equal(evaluateExpression(meet, admittedPrContext('true')), false);
});

test('affected-gate is wired into per-app workflows', () => {
  assert.ok(gated.length > 0, 'expected affected-gate workflows');
});

for (const [file, workflow] of gated) {
  test(`${file}: affected-gate is a fail-open, read-only first job`, () => {
    const gate = workflow.jobs['affected-gate'];
    assert.equal(Object.keys(workflow.jobs)[0], 'affected-gate');
    assert.equal(gate['runs-on'], 'ubuntu-latest');
    assert.deepEqual(
      gate.permissions,
      selectsMain(workflow)
        ? { actions: 'read', contents: 'read' }
        : { contents: 'read' }
    );
    assert.equal(gate['timeout-minutes'], 5);
    assert.equal(gate.needs, undefined);
    // Step failures must never fail the job; run defaults to true.
    assert.ok(
      gate.outputs.run.includes(
        "steps.app.outcome == 'success' && steps.app.outputs.run"
      )
    );
    assert.doesNotMatch(
      gate.outputs.run,
      /github\.ref == 'refs\/heads\/main' && steps\.app\.outputs\.run == 'false'/u
    );
    const [checkout, reset, retry, step] = gate.steps;
    assert.equal(gate.steps.length, 4);
    assert.equal(checkout['continue-on-error'], true);
    assert.equal(checkout.with['persist-credentials'], false);
    assert.equal(step.uses, './.github/actions/affected-gate');
    assert.equal(step['continue-on-error'], true);
    assert.match(checkout.uses, /^actions\/checkout@/u);
    const selectable = selectsMain(workflow)
      ? "github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')"
      : "github.event_name == 'pull_request'";
    assert.equal(checkout.if, selectable);
    assert.equal(checkout.with.ref, '${{ github.sha }}');
    assert.equal(retry.uses, checkout.uses);
    assert.deepEqual(retry.with, checkout.with);
    assert.deepEqual(
      gate.steps.map((s) => s.id),
      ['initial_checkout', 'reset_checkout', 'retry_checkout', 'app']
    );
    for (const part of gate.steps) {
      assert.equal(part['timeout-minutes'], 1);
      assert.equal(part['continue-on-error'], true);
    }
    for (const [
      initial,
      clean,
      second,
      cancelled,
      commit,
      move,
      again,
      select,
    ] of [
      ['success', 'skipped', 'skipped', false, 'ok', false, false, true],
      ['failure', 'success', 'success', false, 'ok', true, true, true],
      ['failure', 'success', 'failure', false, 'ok', true, true, false],
      ['failure', 'failure', 'skipped', false, 'ok', true, false, false],
      ['failure', 'success', 'success', true, 'ok', false, false, false],
      ['skipped', 'skipped', 'skipped', false, 'ok', false, false, false],
      ['success', 'skipped', 'skipped', false, 'other', false, false, false],
      ['failure', 'success', 'success', false, 'other', true, true, false],
    ]) {
      const steps = {
        initial_checkout: { outcome: initial, outputs: { commit } },
        reset_checkout: { outcome: clean },
        retry_checkout: { outcome: second, outputs: { commit } },
      };
      for (const [part, want] of [
        [reset, move],
        [retry, again],
        [step, select],
      ])
        assert.equal(
          evaluateExpression(
            part.if.replace('cancelled()', String(cancelled)),
            { steps, github: { sha: 'ok' } }
          ),
          want
        );
    }
    for (const file of [
      'affected-apps.mjs',
      'affected-apps.extra-edges.json',
      'affected-gate.mjs',
      'ci-plan.mjs',
      'ci-plan-catalog.json',
      ...(selectsMain(workflow)
        ? ['main-supersession.mjs', 'main-supersession.json']
        : []),
    ]) {
      assert.ok(
        checkout.with['sparse-checkout'].includes(`/scripts/ci/${file}`),
        `sparse checkout must include ${file}`
      );
    }
    for (const app of String(step.with.app).split(',')) {
      assert.ok(
        fs.existsSync(path.join(repoRoot, 'apps', app.trim(), 'package.json')),
        `apps/${app} must exist or the gate cannot match it`
      );
    }
  });

  test(`${file}: the gate output fails open outside the affected selection events`, () => {
    const output = workflow.jobs['affected-gate'].outputs.run;
    const run = (eventName, steps, ref) =>
      evaluateExpression(output, {
        github: { event_name: eventName, ref },
        steps,
      });
    for (const eventName of [
      'push',
      'workflow_dispatch',
      'schedule',
      'workflow_run',
      'merge_group',
      'release',
    ]) {
      // Skipped steps leave no outputs. A missing ref still runs.
      assert.equal(run(eventName, {}), 'true', eventName);
      assert.equal(
        run(eventName, {
          app: { outcome: 'success', outputs: { run: 'false' } },
        }),
        'true',
        eventName
      );
    }
    assert.equal(
      run(
        'push',
        { app: { outcome: 'success', outputs: { run: 'false' } } },
        'refs/heads/production'
      ),
      'true'
    );
    assert.equal(run('push', {}, 'refs/heads/main'), 'true');
    assert.equal(
      run(
        'push',
        { app: { outcome: 'success', outputs: { run: 'false' } } },
        'refs/heads/main'
      ),
      selectsMain(workflow) ? 'false' : 'true'
    );
    assert.equal(run('pull_request', {}), 'true');
    for (const value of ['tru', 'fals', '', 'unknown', undefined]) {
      assert.equal(
        run('pull_request', {
          app: { outcome: 'success', outputs: { run: value } },
        }),
        'true'
      );
    }
    assert.equal(
      run('pull_request', {
        app: { outcome: 'failure', outputs: { run: 'false' } },
      }),
      'true'
    );
    assert.equal(
      run('pull_request', {
        app: { outcome: 'success', outputs: { run: 'true' } },
      }),
      'true'
    );
    assert.equal(
      run('pull_request', {
        app: { outcome: 'success', outputs: { run: 'false' } },
      }),
      'false'
    );
  });

  test(`${file}: jobs consume the gate with preserved status guards`, () => {
    const gateIf = String(workflow.jobs['affected-gate'].if ?? '');
    assert.equal(
      evaluateExpression(gateIf, {
        github: { event_name: 'push', ref: 'refs/heads/main' },
      }),
      selectsMain(workflow),
      'affected-gate must run for the workflow’s main push trigger'
    );
    assert.equal(
      evaluateExpression(gateIf, admittedPrContext('true')),
      true,
      'affected-gate must run on ready-for-ci PR'
    );
    let consumers = 0;
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (id === 'affected-gate') continue;
      const condition = String(job.if ?? '');
      if (
        id === 'check-ci' ||
        id === 'deploy' ||
        id.startsWith('native-publish-')
      )
        continue;
      assert.ok(
        condition.includes('needs.affected-gate.outputs.run'),
        `${id}: must consume the app gate`
      );
      consumers += 1;
      const needs = needsOf(job);
      assert.ok(needs.includes('affected-gate'), `${id}: needs`);
      assert.match(condition, /needs\.affected-gate\.outputs\.run == 'true'/u);
      assert.match(condition, /!cancelled\(\)/u, id);
      assert.doesNotMatch(
        condition.replaceAll('!cancelled()', 'true'),
        /\b(always|failure|cancelled)\(\)/u,
        id
      );
      for (const dep of needs) {
        if (dep === 'affected-gate' || dep === 'production-policy') continue;
        assert.match(
          condition,
          new RegExp(`needs\\.${dep}\\.result == 'success'`, 'u'),
          `${id}: must fail closed when ${dep} does not succeed`
        );
      }
      // On pull_request, a skipped affected-gate must never bypass the gate.
      const prSkippedGate = admittedPrContext('');
      prSkippedGate.needs['affected-gate'] = {
        result: 'skipped',
        outputs: {},
      };
      assert.equal(
        evaluateExpression(condition, prSkippedGate),
        false,
        `${id}: PR cannot bypass a skipped affected-gate`
      );
    }
    assert.ok(consumers > 0, 'a gate with no consumer is dead weight');

    // Every transitive descendant of affected-gate (including deploy and
    // native-publish-* jobs that reach affected-gate indirectly) must carry
    // !cancelled() and explicit needs.<dep>.result == 'success' for every
    // direct dependency; otherwise GitHub Actions' implicit success() skips
    // them whenever the ancestor affected-gate is skipped on non-PR pushes.
    const reachable = new Set(['affected-gate']);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [id, job] of Object.entries(workflow.jobs)) {
        if (reachable.has(id)) continue;
        if (needsOf(job).some((dep) => reachable.has(dep))) {
          reachable.add(id);
          grew = true;
        }
      }
    }
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (id === 'affected-gate' || !reachable.has(id)) continue;
      const condition = String(job.if ?? '');
      assert.match(
        condition,
        /!cancelled\(\)/u,
        `${id}: transitive descendant of affected-gate must use !cancelled()`
      );
      assert.doesNotMatch(
        condition.replaceAll('!cancelled()', 'true'),
        /\b(always|failure|cancelled)\(\)/u,
        `${id}: unexpected status function`
      );
      for (const dep of needsOf(job)) {
        if (dep === 'affected-gate') continue;
        if (
          file === 'meet-cloudflare.yaml' &&
          id === 'validate' &&
          dep === 'production-policy'
        )
          continue;
        assert.match(
          condition,
          new RegExp(`needs\\.${dep}\\.result == 'success'`, 'u'),
          `${id}: transitive descendant must fail closed when ${dep} does not succeed`
        );
      }
    }
  });
}

for (const [file, workflow] of gated) {
  const checkCi = workflow.jobs['check-ci'];
  if (!checkCi) continue;
  test(`${file}: the configuration check waits for the gate and skips unaffected pull requests`, () => {
    assert.deepEqual(needsOf(checkCi), ['affected-gate']);
    const skipped = admittedPrContext('false');
    const affected = admittedPrContext('true');
    assert.equal(evaluateExpression(checkCi.if, skipped), false);
    assert.equal(evaluateExpression(checkCi.if, affected), true);
    const push = admittedPrContext('');
    push.github.event_name = 'push';
    push.github.ref = 'refs/heads/main';
    push.needs['affected-gate'] = { result: 'skipped', outputs: {} };
    assert.equal(evaluateExpression(checkCi.if, push), true);
    const unlabeled = admittedPrContext('true');
    unlabeled.github.event.pull_request.labels = [];
    assert.equal(evaluateExpression(checkCi.if, unlabeled), false);
  });
}

// Model the runner's step timeout using the limits in each workflow. A stalled
// checkout never returns a commit. A timed-out step has a failure outcome even
// when continue-on-error lets the job proceed.
for (const both of [false, true]) {
  test(
    both
      ? 'two stalled checkouts retain full qualification'
      : 'a stalled checkout recovers on its only retry',
    () => {
      for (const [file, workflow] of gated) {
        const gate = workflow.jobs['affected-gate'];
        const steps = {};
        const github = { event_name: 'pull_request', sha: 'selected' };
        const evaluate = (value) =>
          evaluateExpression(value.replace('cancelled()', 'false'), {
            github,
            steps,
          });
        let elapsed = 0;
        const attempts = [];
        for (const step of gate.steps) {
          let outcome = 'skipped';
          const outputs = {};
          if (evaluate(step.if)) {
            outcome = 'success';
            if (step.uses?.startsWith('actions/checkout@')) {
              attempts.push(evaluate(step.with.ref));
              const runtime = both || attempts.length === 1 ? Infinity : 10;
              const limit = step['timeout-minutes'] * 60;
              elapsed += Math.min(runtime, limit);
              if (runtime > limit) outcome = 'failure';
              else outputs.commit = github.sha;
            } else {
              elapsed += step['timeout-minutes'] * 60;
              if (step.id === 'app') outputs.run = 'false';
            }
          }
          steps[step.id] = { outcome, outputs };
        }
        assert.deepEqual(attempts, [github.sha, github.sha], file);
        assert.equal(steps.app.outcome, both ? 'skipped' : 'success', file);
        assert.equal(evaluate(gate.outputs.run), both ? 'true' : 'false', file);
        assert.ok(elapsed <= (gate['timeout-minutes'] - 1) * 60, file);
      }
    }
  );
}

test('the composite action accepts only a literal lowercase false', (t) => {
  const { execFileSync } = require('node:child_process');
  const file = path.join(repoRoot, '.github/actions/affected-gate/action.yml');
  const action = JSON.parse(
    execFileSync(
      'bun',
      [
        '-e',
        'console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))',
        file,
      ],
      { encoding: 'utf8' }
    )
  );
  const decision = action.runs.steps.find((s) => s.id === 'decision');
  assert.equal(decision.env.DECISION, '${{ steps.gate.outputs.run }}');
  assert.equal(
    action.outputs.run.value,
    "${{ steps.decision.outputs.run || 'true' }}"
  );
  const dir = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'gate-decision-')
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'out');
  for (const value of [
    'false',
    'FALSE',
    'False',
    'false ',
    'fals',
    'tru',
    'true',
    '',
    'unknown',
  ]) {
    fs.writeFileSync(output, '');
    execFileSync('bash', ['-ec', decision.run], {
      env: { DECISION: value, GITHUB_OUTPUT: output },
    });
    assert.equal(
      fs.readFileSync(output, 'utf8'),
      value === 'false' ? 'run=false\n' : 'run=true\n'
    );
  }
});

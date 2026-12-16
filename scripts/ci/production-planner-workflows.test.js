const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper.js');
const {
  PRODUCTION_CONTROL_PLANE_WORKFLOWS,
} = require('./resolve-production-targets.ts');
const {
  context,
  render,
  workflows,
} = require('./protected-workflow-concurrency-helpers.js');

const planner = readWorkflow('vercel-production.yaml');
const appVerification = planner.jobs['verify-apps'];
const deployJobs = Object.entries(planner.jobs).filter(([id]) =>
  id.startsWith('deploy-')
);
const workflowName = (job) => job.uses.split('/').at(-1);
const controlPlaneJobs = deployJobs.filter(([, job]) =>
  PRODUCTION_CONTROL_PLANE_WORKFLOWS.includes(workflowName(job))
);
const controlPlaneIds = new Set(controlPlaneJobs.map(([id]) => id));
const appsPickerClientJobs = new Set([
  'deploy-apps-native',
  'deploy-calendar-native',
  'deploy-colab-cloudflare',
  'deploy-lettin-cloudflare',
  'deploy-mail-native',
  'deploy-meet-cloudflare',
  'deploy-parley-cloudflare',
  'deploy-tasks',
]);

test('the serialized production planner calls only Cloudflare production workflows', () => {
  // Production releases dispatch from main; a production push never starts it.
  assert.equal(planner.on.push, undefined);
  assert.deepEqual(Object.keys(planner.on), ['workflow_dispatch']);
  assert.equal(planner.concurrency['cancel-in-progress'], false);
  assert.equal(planner.concurrency.queue, 'max');
  assert.match(planner.concurrency.group, /production-deployment-planner/);
  assert.ok(
    planner.jobs.plan.steps.some(({ run }) =>
      run?.includes('scripts/ci/resolve-production-targets.ts')
    )
  );
  assert.deepEqual(
    readdirSync(join(repoRoot, '.github/workflows')).filter((file) =>
      /^vercel-production-.*\.ya?ml$/.test(file)
    ),
    []
  );
  assert.equal(planner.jobs.plan.needs, 'codeql-coverage');
  for (const [id, job] of deployJobs) {
    assert.deepEqual(
      job.needs,
      controlPlaneIds.has(id)
        ? ['plan', 'verify-apps']
        : appsPickerClientJobs.has(id)
          ? ['plan', 'deploy-web-cloudflare']
          : 'plan',
      id
    );
    assert.match(
      job.uses,
      /^\.\/\.github\/workflows\/(?:.*-cloudflare|web-cloudflare-production)\.yaml$/
    );
    if (id === 'deploy-web-cloudflare') continue;
    assert.ok(job.if.includes(`'${job.uses.split('/').at(-1)}'`), id);
  }
  assert.equal(
    planner.jobs['deploy-tasks'].uses,
    './.github/workflows/tasks-cloudflare.yaml'
  );
});

test('verify-apps waits for every app deployment with no checkout or credentials', () => {
  assert.deepEqual(
    [...appVerification.needs].sort(),
    [
      'plan',
      ...deployJobs
        .filter(([id]) => !controlPlaneIds.has(id))
        .map(([id]) => id),
    ].sort()
  );
  assert.deepEqual(appVerification.permissions, {});
  assert.deepEqual(Object.keys(appVerification).sort(), [
    'if',
    'needs',
    'permissions',
    'runs-on',
    'steps',
  ]);
  assert.equal(appVerification.steps.length, 1);
  const [step] = appVerification.steps;
  assert.deepEqual(Object.keys(step).sort(), ['env', 'name', 'run']);
  assert.deepEqual(Object.keys(step.env), ['APP_RESULTS']);
  assert.doesNotMatch(
    step.env.APP_RESULTS + step.run,
    /secrets\.|github\.token|checkout/u
  );
});

function needsFor(workflows, appResult = 'skipped') {
  return {
    ...Object.fromEntries(
      appVerification.needs.map((id) => [id, { result: appResult }])
    ),
    plan: {
      result: 'success',
      outputs: { workflows_json: JSON.stringify(workflows) },
    },
  };
}

test('verify-apps runs for each selected control Worker even when app jobs skip or fail', () => {
  assert.match(appVerification.if, /^always\(\)\s*&&/u);
  assert.deepEqual(
    controlPlaneJobs.map(([, job]) => workflowName(job)).sort(),
    [...PRODUCTION_CONTROL_PLANE_WORKFLOWS].sort()
  );
  for (const [, job] of controlPlaneJobs) {
    const name = workflowName(job);
    for (const appResult of ['skipped', 'success', 'failure', 'cancelled']) {
      assert.equal(
        evaluateExpression(appVerification.if, {
          needs: needsFor([name], appResult),
        }),
        true,
        name
      );
    }
  }
  const apps = deployJobs
    .filter(([id]) => !controlPlaneIds.has(id))
    .map(([, job]) => workflowName(job));
  for (const workflows of [[], apps]) {
    assert.equal(
      evaluateExpression(appVerification.if, { needs: needsFor(workflows) }),
      false
    );
  }
  assert.equal(
    evaluateExpression(appVerification.if, {
      needs: { plan: { result: 'failure', outputs: {} } },
    }),
    false
  );
});

test('verify-apps requires successful planning even with selected control Workers', () => {
  for (const result of ['failure', 'skipped', 'cancelled']) {
    const needs = needsFor(PRODUCTION_CONTROL_PLANE_WORKFLOWS);
    needs.plan.result = result;
    assert.equal(
      evaluateExpression(appVerification.if, { needs }),
      false,
      result
    );
  }
});

test('verify-apps rejects a failed or cancelled app and accepts success and skipped', () => {
  const [step] = appVerification.steps;
  for (const result of ['success', 'skipped', 'failure', 'cancelled']) {
    for (const id of appVerification.needs) {
      if (id === 'plan') continue;
      const needs = needsFor(PRODUCTION_CONTROL_PLANE_WORKFLOWS);
      needs[id].result = result;
      const gate = spawnSync('bash', ['-e', '-c', step.run], {
        encoding: 'utf8',
        env: {
          ...process.env,
          APP_RESULTS: renderTemplate(step.env.APP_RESULTS, { needs }),
        },
      });
      assert.ifError(gate.error);
      const passes = result === 'success' || result === 'skipped';
      assert.equal(
        gate.status,
        passes ? 0 : 1,
        `${id} ${result}: ${gate.stdout}${gate.stderr}`
      );
      if (!passes)
        assert.match(gate.stdout, /::error::Control-plane publication/u);
    }
  }
});

test('control Workers require a successful verify-apps result and their own selection', () => {
  for (const [id, job] of controlPlaneJobs) {
    assert.deepEqual(job.needs, ['plan', 'verify-apps'], id);
    const name = workflowName(job);
    for (const result of ['success', 'skipped', 'failure', 'cancelled']) {
      const needs = needsFor([name]);
      needs['verify-apps'] = { result };
      assert.equal(
        evaluateExpression(job.if, { needs }),
        result === 'success',
        `${id} ${result}`
      );
    }
    const otherWorkers = PRODUCTION_CONTROL_PLANE_WORKFLOWS.filter(
      (workflow) => workflow !== name
    );
    assert.equal(
      evaluateExpression(job.if, {
        needs: {
          ...needsFor(otherWorkers),
          'verify-apps': { result: 'success' },
        },
      }),
      false,
      id
    );
  }
});

test('Apps picker clients require successful Web verification before deployment', () => {
  for (const id of appsPickerClientJobs) {
    const job = planner.jobs[id];
    assert.deepEqual(job.needs, ['plan', 'deploy-web-cloudflare'], id);
    // A status function can override the implicit success() dependency check.
    assert.doesNotMatch(job.if, /\b(?:always|cancelled|failure)\s*\(/u, id);
  }
});

test('the planner verifies Web when production planning selects it', () => {
  const web = planner.jobs['deploy-web-cloudflare'];
  assert.equal(web.uses, './.github/workflows/web-cloudflare-production.yaml');
  assert.equal(
    web.if,
    "needs.plan.outputs.superseded == 'false' && needs.plan.outputs.verify_web == 'true'"
  );
  assert.deepEqual(web.permissions, { contents: 'read', deployments: 'write' });
});

test('production planner callees keep concurrency independent of the caller', () => {
  const calls = (workflow) =>
    Object.values(workflow.jobs).flatMap((job) => {
      const local = /^\.\/\.github\/workflows\/(.+)$/u.exec(job.uses ?? '');
      return local ? [local[1]] : [];
    });
  const direct = calls(planner);
  assert.ok(direct.length > 1, 'the planner must call multiple workflows');
  const reachable = new Set(direct);
  for (const file of reachable) {
    assert.ok(workflows[file], file);
    for (const callee of calls(workflows[file])) reachable.add(callee);
  }
  const groupOf = ({ concurrency }) =>
    typeof concurrency === 'string' ? concurrency : concurrency?.group;
  const callerWorkflow =
    /\bgithub\s*(?:\.\s*workflow\b|\[\s*['"]workflow['"]\s*\])/iu;
  assert.deepEqual(
    [...reachable].filter((file) =>
      callerWorkflow.test(groupOf(workflows[file]) ?? '')
    ),
    [],
    'planner callees must not derive group identity from the caller workflow name'
  );

  for (const event of ['push', 'workflow_dispatch']) {
    const github = {
      ...context('refs/heads/production', 'revision', 1, event),
      workflow: planner.name,
    };
    const groups = new Map();
    for (const file of ['vercel-production.yaml', ...direct]) {
      const group = groupOf(workflows[file]);
      if (!group) continue;
      const key = render(group, github).toLowerCase();
      assert.ok(
        !groups.has(key),
        `${event}: ${file} collides with ${groups.get(key)}`
      );
      groups.set(key, file);
    }
  }
});

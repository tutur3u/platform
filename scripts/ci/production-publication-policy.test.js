const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} = require('node:fs');
const { join } = require('node:path');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const {
  apps,
  fixture,
  plan,
  planEvents,
  runPolicy,
  subprocessTimeout,
} = require('./production-publication-policy-harness.js');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');
const { evaluateExpression } = require('./github-expression-test-helper.js');

test('retired Vercel apps are absent from the production plan', async () => {
  const { productionPublicationHold } =
    await import('./production-publication-policy.ts');
  const planner = readWorkflow('vercel-production.yaml');
  for (const app of [
    'chat',
    'cms',
    'drive',
    'forms',
    'teach',
    'tools',
    'track',
  ]) {
    assert.ok(!Object.hasOwn(planner.jobs, `deploy-${app}`));
    assert.match(
      productionPublicationHold(`vercel-production-${app}.yaml`),
      /publisher retired/
    );
    assert.ok(
      !existsSync(
        join(repoRoot, '.github/workflows', `vercel-production-${app}.yaml`)
      )
    );
  }
});

const heldPolicy = Object.fromEntries(
  apps.map((app) => [
    app,
    {
      state: 'held',
      reason: `held for wave-${app === 'shortener' ? 2 : 1} cutover`,
    },
  ])
);
const heldReason = /held for wave-\d cutover/;

const cfWrite =
  /\b(?:cf|cloudflare)(?:@[^\s]+)?\s+(?:deploy\b|workers\s+(?:(?:versions|deployments)\s+create|triggers\s+deploy|secrets\s+(?:update|delete))|d1\s+migrations\s+apply)/u;

const hasPublicationCommand = (publicationStepCommand) =>
  cfWrite.test(publicationStepCommand) ||
  /vercel (?:pull|build|deploy)|wrangler (?:deploy|secret)|void-cf-publisher\.mjs (?:publish|assign)|'deploy', '--prebuilt'|cf deploy --prebuilt/.test(
    publicationStepCommand
  );

const remoteMigration =
  /\bdb:migrate:remote\b|\bd1-migrations\.mjs\s+[^;|\n]*--remote\b/u;

function publicationWrites(jobs) {
  return Object.entries(jobs).filter(([, value]) =>
    value.steps?.some((step) =>
      (step.run ?? step.with?.command ?? '')
        .replace(/\\\r?\n/g, ' ')
        .split(/[;\n|]|&&/u)
        .some(
          (command) =>
            remoteMigration.test(command) ||
            (hasPublicationCommand(command) &&
              !/(?:^|\s)--dry-run(?:\s|$)/u.test(command))
        )
    )
  );
}

test('publication policy recognizes cf writes and keeps reads separate', () => {
  for (const command of [
    'bun x --no-install cf deploy --prebuilt',
    'node_modules/.bin/cf workers versions create',
    'cf workers deployments create',
    'cf workers triggers deploy',
    'cf workers secrets update',
    'cf workers secrets delete',
    'cf d1 migrations apply',
  ])
    assert.ok(hasPublicationCommand(command), command);
  assert.equal(hasPublicationCommand('cf workers secrets list'), false);
  assert.equal(hasPublicationCommand('cf workers versions get'), false);
});

test('a dry run cannot mask a separate publication in the same step', () => {
  const writes = (run) => publicationWrites({ job: { steps: [{ run }] } });
  const dry = 'cf deploy --prebuilt \\\n  --dry-run';
  assert.deepEqual(writes(dry), []);
  for (const separator of ['\n', '; ', ' && ', ' || '])
    assert.equal(
      writes(dry + separator + 'cf workers versions create').length,
      1
    );
  assert.equal(writes('cf deploy --dry-run=false').length, 1);
  for (const command of [
    'bun run db:migrate:remote',
    'node apps/lettin/scripts/d1-migrations.mjs --remote',
    'cf workers versions create',
  ]) {
    assert.equal(writes(dry + ' | ' + command).length, 1);
    assert.equal(writes(command + ' | ' + dry).length, 1);
  }
  assert.deepEqual(writes('node scripts/d1-migrations.mjs --local'), []);
});

const mutations = {
  missing(policy, app) {
    delete policy[app];
  },
  empty(policy, app) {
    policy[app] = '';
  },
  malformed(policy, app) {
    policy[app] = { state: 'admitted', reason: 'reviewed' };
  },
  'removed hold without admission'(policy, app) {
    policy[app] = {};
  },
  'explicit hold'() {},
};
for (const app of apps.filter((name) => name !== 'mind')) {
  for (const [label, mutate] of Object.entries(mutations)) {
    test(`${app}: ${label} holds native/legacy planner targets and CLI`, async (t) => {
      const policy = structuredClone(heldPolicy);
      mutate(policy, app);
      const workflows = [
        `${app}-cloudflare.yaml`,
        `vercel-production-${app}.yaml`,
      ];
      const root = fixture(t, policy);
      const [decisions, pushDecisions] = await planEvents(root, workflows, [
        'workflow_dispatch',
        'push',
      ]);
      assert.deepEqual(pushDecisions, decisions);
      assert.equal(decisions.length, 2);
      for (const [index, workflow] of workflows.entries()) {
        assert.equal(decisions[index].workflowName, workflow);
        assert.equal(decisions[index].shouldRun, false);
        assert.equal(decisions[index].held, true);
        assert.equal(decisions[index].changeResult.source, 'publication-hold');
        const expectedReason = workflow.startsWith('vercel-production-')
          ? /publisher retired/
          : heldReason;
        assert.match(decisions[index].reason, expectedReason);
        const result = await runPolicy(root, workflow);
        assert.equal(result.output, 'allowed=false\n');
        assert.match(result.stdout, expectedReason);
        assert.match(result.summary, expectedReason);
      }
    });
  }
}

for (const workflow of [
  'meet-cloudflare.yml',
  'unknown.yaml',
  'supabase-production.yaml',
]) {
  test(`unknown publisher ${workflow} holds in planner and CLI`, async (t) => {
    const root = fixture(t, heldPolicy);
    const [decision] = await plan(root, [workflow]);
    assert.equal(decision.shouldRun, false);
    assert.equal(decision.held, true);
    assert.match(decision.reason, /unknown production workflow/);
    assert.equal((await runPolicy(root, workflow)).output, 'allowed=false\n');
  });
}

for (const invalidPolicy of [
  null,
  '',
  [],
  {},
  { ...heldPolicy, typo: { state: 'held', reason: 'held' } },
  { ...heldPolicy, mail: { state: 'held', reason: ' ' } },
  { ...heldPolicy, mail: { state: 'held', reason: 'held\nallowed=true' } },
  { ...heldPolicy, mail: { state: 'held', reason: 'held', allowed: true } },
  {
    ...heldPolicy,
    mail: { state: 'admitted', reason: 'reviewed', surfaces: ['unknown'] },
  },
  {
    ...heldPolicy,
    meet: {
      state: 'admitted',
      reason: 'frontend only',
      surfaces: ['frontend'],
    },
  },
]) {
  test(`invalid policy schema holds protected publication: ${JSON.stringify(invalidPolicy)}`, async (t) => {
    const root = fixture(t, invalidPolicy);
    const [decision] = await plan(root, ['meet-cloudflare.yaml']);
    assert.equal(decision.shouldRun, false);
    assert.equal(decision.held, true);
    assert.equal(
      (await runPolicy(root, 'meet-cloudflare.yaml')).output,
      'allowed=false\n'
    );
  });
}

for (const app of apps.filter((name) => name !== 'mind')) {
  test(`${app}: explicit reviewed admission permits planner selection and native CLI`, async (t) => {
    const policy = structuredClone(heldPolicy);
    policy[app] = {
      state: 'admitted',
      reason: 'qualified cutover reviewed',
      surfaces: app === 'meet' ? ['frontend', 'realtime-do'] : ['frontend'],
    };
    const workflow = `${app}-cloudflare.yaml`;
    const root = fixture(t, policy);
    const [decision] = await plan(root, [workflow]);
    assert.equal(decision.shouldRun, true);
    assert.notEqual(decision.held, true);
    assert.equal((await runPolicy(root, workflow)).output, 'allowed=true\n');
  });
}

test('all per-app Vercel publishers are retired regardless of switchboard or dispatch', async (t) => {
  const root = fixture(t, { meet: null });
  const workflows = [
    'vercel-production-inventory.yaml',
    'vercel-production-platform.yaml',
    'vercel-production-finance.yaml',
    'vercel-production-future-app.yaml',
    'vercel-production-meet.yml',
  ];
  for (const decisions of await planEvents(root, workflows, [
    'push',
    'workflow_dispatch',
  ])) {
    for (const decision of decisions) {
      assert.equal(decision.held, true);
      assert.equal(decision.shouldRun, false);
      assert.match(decision.reason, /publisher retired/);
    }
  }
});

test('Calendar, Meet, Mail and Apps admissions open only their publishers', async (t) => {
  const root = fixture(t);
  for (const workflow of ['calendar-cloudflare.yaml', 'meet-cloudflare.yaml'])
    assert.equal((await runPolicy(root, workflow)).output, 'allowed=true\n');
  const [pushDecisions, dispatchDecisions] = await planEvents(
    root,
    [
      'calendar-cloudflare.yaml',
      'vercel-production-calendar.yaml',
      'meet-cloudflare.yaml',
      'vercel-production-meet.yaml',
    ],
    ['push', 'workflow_dispatch']
  );
  for (const [event, [native, legacy, meetNative, meetLegacy]] of [
    ['push', pushDecisions],
    ['workflow_dispatch', dispatchDecisions],
  ]) {
    assert.equal(native.shouldRun, true);
    assert.equal(legacy.shouldRun, false);
    if (event === 'push') {
      assert.equal(meetNative.shouldRun, false);
      assert.equal(meetNative.held, true);
      assert.match(meetNative.reason, /fails closed/u);
    } else assert.equal(meetNative.shouldRun, true);
    assert.equal(meetLegacy.shouldRun, false);
  }
  for (const app of ['mail', 'apps'])
    assert.equal(
      (await runPolicy(root, `${app}-cloudflare.yaml`)).output,
      'allowed=true\n'
    );
});

test('admitted apps refuse a dispatch of their switched-off Vercel publishers', async (t) => {
  const root = fixture(t);
  const disabled = /publisher retired/;
  for (const app of ['calendar', 'meet', 'mail', 'apps']) {
    const legacy = await runPolicy(root, `vercel-production-${app}.yaml`);
    assert.equal(legacy.output, 'allowed=false\n');
    assert.match(legacy.stdout, disabled);
    assert.match(legacy.summary, disabled);
    assert.equal(
      (await runPolicy(root, `${app}-cloudflare.yaml`)).output,
      'allowed=true\n'
    );
  }
});

test('a known publisher switched off in the switchboard holds on dispatch', async (t) => {
  const root = fixture(t);
  const workflow = 'tasks-cloudflare.yaml';
  assert.equal((await runPolicy(root, workflow)).output, 'allowed=true\n');
  const config = join(root, 'tuturuuu.ci.ts');
  const source = readFileSync(config, 'utf8');
  assert.ok(source.includes(`'${workflow}': true,`));
  writeFileSync(
    config,
    source.replace(`'${workflow}': true,`, `'${workflow}': false,`)
  );
  const [decision] = await plan(root, [workflow]);
  assert.equal(decision.shouldRun, false);
  assert.equal(decision.held, true);
  assert.match(decision.reason, /switchboard/);
  assert.equal((await runPolicy(root, workflow)).output, 'allowed=false\n');
});

test('Workspace admission opens only its route-free seal workflow and adds no publisher', async (t) => {
  const root = fixture(t);
  assert.equal(
    (await runPolicy(root, 'workspace-cloudflare.yaml')).output,
    'allowed=true\n'
  );
  // Admission is route-free upload only: no gateway routes, no Vercel publisher.
  assert.equal(
    existsSync(
      join(repoRoot, '.github/workflows/vercel-production-workspace.yaml')
    ),
    false
  );
  const { jobs } = readWorkflow('workspace-cloudflare.yaml');
  assert.deepEqual(
    publicationWrites(jobs).map(([name]) => name),
    []
  );
  assert.match(
    jobs['workspace-cutover-artifact'].if,
    /github\.event_name == 'workflow_dispatch'/
  );
});

for (const app of ['git', 'shortener'])
  test(`${app} admission opens its route-free upload and retires its Vercel publisher`, async (t) => {
    const root = fixture(t);
    const native = await runPolicy(root, `${app}-cloudflare.yaml`);
    assert.equal(native.output, 'allowed=true\n');
    const vercel = await runPolicy(root, `vercel-production-${app}.yaml`);
    assert.equal(vercel.output, 'allowed=false\n');
    assert.match(vercel.stdout, /publisher retired/);
    assert.match(vercel.summary, /publisher retired/);
    // The sealed artifact job never writes to a provider.
    const { jobs } = readWorkflow(`${app}-cloudflare.yaml`);
    assert.deepEqual(publicationWrites(jobs), []);
  });

const publishers = [
  { workflow: 'meet-cloudflare.yaml', job: 'deploy' },
  { workflow: 'mastermind-cloudflare.yaml', job: 'deploy' },
];
for (const { workflow, job } of publishers) {
  test(`${workflow}: every production write depends on the early shared policy gate`, async (t) => {
    const { jobs } = readWorkflow(workflow);
    const gate = jobs['production-policy'];
    assert.match(gate.if, /github\.ref == 'refs\/heads\/production'/);
    assert.equal(
      gate.outputs.allowed,
      workflow === 'meet-cloudflare.yaml'
        ? "${{ steps.admission.outputs.superseded != 'true' && steps.policy.outputs.allowed == 'true' }}"
        : '$' + '{{ steps.policy.outputs.allowed }}'
    );
    assert.equal(gate['continue-on-error'], undefined);
    const policy = gate.steps.find((step) => step.id === 'policy');
    assert.equal(
      policy.run,
      `node scripts/ci/production-publication-policy.ts ${workflow} "$GITHUB_STEP_SUMMARY"`
    );
    assert.equal(policy.if, undefined);
    assert.equal(policy['continue-on-error'], undefined);
    assert.ok(
      gate.steps.findIndex((step) =>
        step.uses?.startsWith('actions/checkout@')
      ) < gate.steps.indexOf(policy)
    );
    assert.ok(
      gate.steps.findIndex((step) =>
        step.uses?.startsWith('actions/setup-node@')
      ) < gate.steps.indexOf(policy)
    );
    assert.ok(jobs[job].needs.includes('production-policy'));
    const needs = {
      'verify-main-reachability': { result: 'success' },
      artifact: { result: 'success' },
      validate: { result: 'success' },
      'restored-artifact': { result: 'success' },
      'production-policy': { result: 'success', outputs: { allowed: 'true' } },
    };
    const production = {
      github: { ref: 'refs/heads/production', event_name: 'push' },
      inputs: {},
      needs,
    };
    assert.equal(evaluateExpression(jobs[job].if, production), true);
    assert.equal(
      evaluateExpression(jobs[job].if, {
        ...production,
        needs: { ...needs, 'production-policy': { result: 'failure' } },
      }),
      false
    );
    if (workflow === 'meet-cloudflare.yaml') {
      const source = 'a'.repeat(40);
      const standalone = readWorkflow('meet-realtime-cloudflare.yaml');
      assert.equal(standalone.jobs.publish.needs, 'qualify');
      assert.match(
        standalone.jobs.publish.if,
        /needs\.qualify\.result == 'success'/u
      );
      assert.ok(
        standalone.jobs.qualify.steps.some((step) =>
          step.run?.includes(
            "productionPublicationHold('meet-cloudflare.yaml')"
          )
        )
      );
      const realtime = {
        github: {
          ref: 'refs/heads/main',
          repository: 'tutur3u/platform',
          event_name: 'workflow_dispatch',
          workflow_ref:
            'tutur3u/platform/.github/workflows/meet-realtime-cloudflare.yaml@refs/heads/main',
          sha: source,
        },
        inputs: {
          realtime_only: true,
          source_sha: source,
          realtime_sha256: 'digest',
        },
        vars: {
          MEET_DEDICATED_PRODUCTION_ENV_READY: 'true',
          DEPLOY_COORDINATOR_MODE: 'enforce',
        },
      };
      assert.equal(evaluateExpression(jobs[job].if, realtime), true);
      assert.equal(
        evaluateExpression(jobs[job].if, {
          ...realtime,
          github: {
            ...realtime.github,
            workflow_ref: realtime.github.workflow_ref.replace(
              'meet-realtime',
              'meet'
            ),
          },
        }),
        false
      );
    }
    const writes = publicationWrites(jobs);
    assert.deepEqual(
      writes.map(([name]) => name),
      [job]
    );
    const result = await runPolicy(
      fixture(t, heldPolicy),
      workflow,
      policy.run
    );
    assert.equal(result.output, 'allowed=false\n');
    assert.match(result.summary, heldReason);
  });
}

test('standalone Realtime qualification executes the held production policy', (t) => {
  const root = fixture(t, heldPolicy);
  for (const path of [
    'scripts/ci/independent-release-ci.mjs',
    'scripts/ci/queue-test-proof.mjs',
    'scripts/ci/release-relevant-ci.mjs',
    'scripts/ci/vitest-release-inputs.mjs',
  ]) {
    copyFileSync(join(repoRoot, path), join(root, path));
  }
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const source = 'a'.repeat(40);
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
[ "$2" = repos/tutur3u/platform/git/ref/heads/main ] || exit 1
printf '%s\n' '{"ref":"refs/heads/main","object":{"sha":"${source}"}}'
`,
    { mode: 0o700 }
  );
  const qualify = readWorkflow('meet-realtime-cloudflare.yaml').jobs.qualify;
  const step = qualify.steps.find(
    ({ name }) =>
      name === 'Require exact main admission and the realtime closure'
  );
  assert.ok(step);
  const result = spawnSync('bash', ['-c', step.run], {
    cwd: root,
    encoding: 'utf8',
    timeout: subprocessTimeout,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: source,
      SOURCE_SHA: source,
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Error:.*held for wave-\d cutover/u);
});

test('all unrelated real production targets retain planner selection with invalid wave-1 policy', async (t) => {
  const { cloudflareProductionTargets } = await import('../../tuturuuu.ts');
  const workflows = cloudflareProductionTargets
    .filter(({ app }) => !apps.includes(app))
    .map(({ productionWorkflow }) => productionWorkflow);
  const original = await plan(fixture(t, heldPolicy), workflows);
  const invalid = await plan(fixture(t, {}), workflows);
  assert.deepEqual(invalid, original);
  assert.ok(original.some(({ shouldRun }) => shouldRun));
});

for (const app of ['calendar', 'mail', 'apps']) {
  test(`${app}: native staging policy allows trusted staging while shared production policy holds`, async (t) => {
    const directory = fixture(t, heldPolicy);
    assert.equal(
      (await runPolicy(directory, `${app}-cloudflare.yaml`)).output,
      'allowed=false\n'
    );
    const profilesPath = join(
      directory,
      'scripts/ci/wave1-native-profiles.json'
    );
    const profiles = JSON.parse(readFileSync(profilesPath, 'utf8'));
    profiles.productionHold = null;
    writeFileSync(profilesPath, JSON.stringify(profiles));
    const output = join(directory, 'staging-output');
    for (const [profile, ref, event, enabled, allowed] of [
      ['staging', 'refs/heads/main', 'push', 'true', true],
      ['staging', 'refs/heads/main', 'workflow_dispatch', 'true', true],
      ['staging', 'refs/heads/main', 'push', '', false],
      ['staging', 'refs/heads/production', 'push', 'true', false],
      ['production', 'refs/heads/production', 'push', 'true', false],
    ]) {
      writeFileSync(output, '');
      execFileSync(
        process.execPath,
        [
          'scripts/ci/wave1-native-publish.mjs',
          'policy',
          app,
          profile,
          'a'.repeat(40),
        ],
        {
          cwd: directory,
          env: {
            ...process.env,
            GITHUB_OUTPUT: output,
            GITHUB_REF: ref,
            GITHUB_EVENT_NAME: event,
            WAVE1_STAGING_PUBLISH_ENABLED: enabled,
            WAVE1_STAGING_PUBLICATION_ADMISSION: JSON.stringify({
              schema: 1,
              app,
              sourceSha: 'a'.repeat(40),
              artifactSha256: 'b'.repeat(64),
              ...profiles.stagingAdmission,
            }),
          },
          timeout: subprocessTimeout,
        }
      );
      assert.equal(readFileSync(output, 'utf8'), `allowed=${allowed}\n`);
    }
  });
}

test('Mastermind publishes only its sealed artifact from the gated deploy job', () => {
  assert.equal(
    existsSync(
      join(repoRoot, '.github/workflows/vercel-production-mastermind.yaml')
    ),
    false
  );
  const { jobs } = readWorkflow('mastermind-cloudflare.yaml');
  assert.deepEqual(Object.keys(jobs), [
    'affected-gate',
    'verify-main-reachability',
    'artifact',
    'production-policy',
    'deploy',
    'record-deployment',
  ]);
  assert.match(jobs.artifact.env.MASTERMIND_SOURCE_SHA, /github\.sha/);
  assert.deepEqual(jobs.deploy.needs, [
    'verify-main-reachability',
    'artifact',
    'production-policy',
  ]);
  assert.equal(jobs.deploy.environment, 'mastermind-production');
  assert.equal(jobs.deploy.env.SOURCE_SHA, '${{ github.sha }}');
  assert.deepEqual(
    publicationWrites(jobs).map(([name]) => name),
    ['deploy']
  );
  const secrets = jobs.deploy.steps.find((step) => step.id === 'secrets');
  assert.match(secrets.run, /workers\/scripts\/tuturuuu-mastermind\/secrets/);
  for (const name of [
    'MASTERMIND_OWNER_EMAIL',
    'OWNER_IDS',
    'TUTURUUU_APP_COORDINATION_SECRET',
  ])
    assert.match(secrets.run, new RegExp(name));
  assert.doesNotMatch(secrets.run, /CF_ACCESS_/);
  assert.match(secrets.run, /missing required secret names/);
  assert.match(secrets.run, /exists=false/);
  assert.doesNotMatch(secrets.run, /bun x --no-install/);
});

test('the production app deny-list holds exactly the listed apps and never web', () => {
  const listed = execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '--eval',
      `import { productionAppExclusions } from './tuturuuu.ci.ts';
const keys = Object.keys(productionAppExclusions).sort();
if (keys.includes('web') || keys.includes('platform')) throw new Error(keys.join(','));
console.log(keys.join(','));`,
    ],
    { cwd: repoRoot, encoding: 'utf8', timeout: subprocessTimeout }
  );
  assert.equal(listed.trim(), 'colab,hive,lettin,mind,parley');
});

test('an exemption record holds planner publication but not the manual path', async (t) => {
  const policy = structuredClone(heldPolicy);
  policy.calendar = {
    state: 'admitted',
    reason: 'reviewed',
    surfaces: ['frontend'],
  };
  const root = fixture(t, policy);
  const config = join(root, 'tuturuuu.ci.ts');
  const exempt =
    '{"calendar":{"reason":"needs a private smoke first","owner":"prod-owner","approvedOn":"2026-11-25","source":"none"}}';
  writeFileSync(
    config,
    readFileSync(config, 'utf8').replace(
      'export const productionPublicationExemptions = {};',
      `export const productionPublicationExemptions = ${exempt};`
    )
  );
  const [pushExempt, dispatchExempt] = await planEvents(
    root,
    ['calendar-cloudflare.yaml'],
    ['push', 'workflow_dispatch']
  );
  for (const [ev, [d]] of [
    ['push', pushExempt],
    ['workflow_dispatch', dispatchExempt],
  ]) {
    assert.equal(d.shouldRun, false, ev);
    assert.equal(d.held, true, ev);
    assert.match(d.reason, /held from automatic publication/);
  }
  const automatic = await runPolicy(
    root,
    'calendar-cloudflare.yaml',
    `"${process.execPath}" scripts/ci/production-publication-policy.ts calendar-cloudflare.yaml "$GITHUB_STEP_SUMMARY" --automatic`
  );
  assert.equal(automatic.output, 'allowed=false\n');
  assert.match(automatic.summary, /needs a private smoke first/);
  assert.equal(
    (await runPolicy(root, 'calendar-cloudflare.yaml')).output,
    'allowed=true\n'
  );
});

test('every planner caller asks the policy for automatic admission', () => {
  for (const app of ['calendar', 'mail', 'apps']) {
    const job = readWorkflow(`${app}-cloudflare.yaml`).jobs[
      'production-policy'
    ];
    const { run } = job.steps.find(({ id }) => id === 'policy');
    assert.match(run, new RegExp(`${app}-cloudflare\\.yaml .* --automatic$`));
  }
});

test('policy CLI entrypoint writes GITHUB_OUTPUT and summary for both admitted and held workflows', async (t) => {
  const root = fixture(t);
  const admitted = await runPolicy(
    root,
    'calendar-cloudflare.yaml',
    `"${process.execPath}" scripts/ci/production-publication-policy.ts calendar-cloudflare.yaml "$GITHUB_STEP_SUMMARY"`
  );
  assert.equal(admitted.output, 'allowed=true\n');
  assert.match(admitted.stdout, /publication admitted by source policy/);
  assert.match(admitted.summary, /## Production publication policy/);

  const heldRoot = fixture(t, heldPolicy);
  const held = await runPolicy(
    heldRoot,
    'calendar-cloudflare.yaml',
    `"${process.execPath}" scripts/ci/production-publication-policy.ts calendar-cloudflare.yaml "$GITHUB_STEP_SUMMARY"`
  );
  assert.equal(held.output, 'allowed=false\n');
  assert.match(held.stdout, heldReason);
  assert.match(held.summary, heldReason);
});

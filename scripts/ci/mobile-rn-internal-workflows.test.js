const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const read = (name) => readWorkflow(name, { raw: true });
const delivery = read('mobile-rn-internal-delivery.yaml');
const hold = read('mobile-rn-internal-hold.yaml');
const timer = read('mobile-rn-internal-timer.yaml');
const store = read('mobile-deploy-stores.yaml');
const { jobs } = delivery;
const { inputs } = delivery.on.workflow_dispatch;
const facts = import('../mobile-deployment/rn-timer/facts.mjs');
const platforms = ['android', 'ios'];
const guarded = ['rn-admission', 'rn-deliver-android', 'rn-deliver-ios'];
const text = (value) => JSON.stringify(value);
const steps = (job) => job.steps ?? [];
const code = (job) =>
  steps(job)
    .map((step) => step.run ?? '')
    .join('\n');
const named = (job, name) => {
  const found = steps(job).filter((step) => step.name === name);
  assert.equal(found.length, 1, name);
  return found[0];
};
const bash = (script, env) =>
  spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });

test('the delivery has two internal targets and no way to a wider audience', () => {
  assert.deepEqual(Object.keys(delivery.on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(inputs), [
    'mode',
    'expected_sha',
    'upload',
    'timer_run',
  ]);
  assert.deepEqual(inputs.mode.options, [
    'rn_internal_android',
    'rn_internal_ios',
  ]);
  assert.equal(inputs.upload.default, false);
  assert.equal(inputs.expected_sha.required, true);
  assert.deepEqual(Object.keys(jobs), [
    'check-ci',
    'rn-admission',
    'rn-allocate',
    'rn-qualify',
    'rn-compile',
    'rn-deliver-android',
    'rn-deliver-ios',
    'rn-clean-up',
  ]);
  assert.doesNotMatch(
    text(delivery).replace(/mobile-store-beta/g, ''),
    /BETA_|_BETA|EXTERNAL|submit|promot|rollout|ios-pending|PLAY_TRACK|PLAY_BETA|fastlane|altool|review-queue|store-publish/i
  );
});

test('the track and the group are fixed in files, not chosen by a run', () => {
  const group = named(
    jobs['rn-deliver-ios'],
    'Deliver to the internal TestFlight group'
  );
  assert.equal(group.env.TESTFLIGHT_INTERNAL_GROUP_NAME, 'Internal');
  for (const job of Object.values(jobs))
    for (const step of steps(job))
      if (step.env?.INTERNAL_GROUP)
        assert.equal(step.env.INTERNAL_GROUP, 'Internal');
  assert.doesNotMatch(text(delivery), /inputs\.(?:internal_group|track|group)/);
  // The Android upload takes no track at all; the script knows one.
  const play = named(
    jobs['rn-deliver-android'],
    'Deliver to Google Play internal'
  );
  assert.deepEqual(Object.keys(play.env), [
    'GH_TOKEN',
    'MOBILE_RN_SIGNED_SHA256',
    'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH',
  ]);
  const [, upload] = readFileSync(
    'scripts/mobile-deployment/play-beta.mjs',
    'utf8'
  ).split('export async function uploadInternal(');
  assert.match(upload.split('\nexport ')[0], /track: 'internal'/);
  assert.match(
    readFileSync('scripts/mobile-deployment/react-native-internal.mjs', 'utf8'),
    /upload = uploadInternal\b/
  );
  const sender = readFileSync(
    'scripts/mobile-deployment/react-native-store.mjs',
    'utf8'
  );
  assert.match(sender, /publishAndroid\(/);
  assert.doesNotMatch(sender, /publishPlayBeta|submit|promot/i);
});

test('each mode starts only the upload of its own platform, from main', () => {
  const starts = (id, mode, ref = 'refs/heads/main') =>
    Boolean(
      evaluateExpression(jobs[id].if, {
        github: {
          repository: 'tutur3u/platform',
          event_name: 'workflow_dispatch',
          ref,
        },
        inputs: { mode, upload: true },
        needs: {},
      })
    );
  for (const platform of platforms)
    for (const other of platforms) {
      const id = `rn-deliver-${platform}`;
      assert.equal(starts(id, `rn_internal_${other}`), platform === other);
      assert.equal(starts(id, `rn_internal_${other}`, 'refs/heads/x'), false);
    }
  assert.match(jobs['check-ci'].if, /github\.ref == 'refs\/heads\/main'/);
  assert.match(
    jobs['rn-admission'].if,
    /check-ci\.outputs\.should_run == 'true'/
  );
  for (const id of ['rn-allocate', 'rn-qualify', 'rn-compile', ...guarded])
    if (id !== 'rn-admission')
      assert([jobs[id].needs].flat().includes('rn-admission'), id);
});

test('the delivery and the timer are switched off', () => {
  const config = readFileSync('tuturuuu.ci.ts', 'utf8');
  assert.match(config, /'mobile-rn-internal-delivery\.yaml': false/);
  assert.match(config, /'mobile-deploy-stores\.yaml': false/);
  assert.equal(
    jobs['check-ci'].with.workflow_name,
    'mobile-rn-internal-delivery.yaml'
  );
  const off = (value) =>
    !evaluateExpression(timer.jobs.upload.if, {
      github: {
        repository: 'tutur3u/platform',
        event_name: 'schedule',
        ref: 'refs/heads/main',
        run_attempt: 1,
      },
      vars: { MOBILE_RN_INTERNAL_TIMER: value },
    });
  assert.equal(off(''), true);
  assert.equal(off('upload-approved-app'), false);
});

test('only a release account or a start that names a timer run may begin', () => {
  for (const id of guarded) {
    const [first] = jobs[id].steps;
    assert.equal(first.name, 'Require a release account', id);
    assert.equal(first.if, undefined);
    assert.equal(first['continue-on-error'], undefined);
    assert.equal(first.env.TIMER_RUN, '${{ inputs.timer_run }}');
    const start = (actor, { by = actor, timerRun = '', attempt = '1' } = {}) =>
      bash(first.run, {
        GITHUB_ACTOR: actor,
        GITHUB_TRIGGERING_ACTOR: by,
        GITHUB_RUN_ATTEMPT: attempt,
        TIMER_RUN: timerRun,
      }).status;
    const bot = 'github-actions[bot]';
    assert.equal(start('vhpx'), 0);
    assert.equal(start(bot, { timerRun: '12' }), 0);
    // The bot alone proves nothing, and a person cannot pose as the timer.
    assert.equal(start(bot), 1);
    assert.equal(start('vhpx', { timerRun: '12' }), 1);
    assert.equal(start(bot, { timerRun: '12', by: 'vhpx' }), 1);
    for (const [actor, by] of [
      ['someone'],
      ['vhpx', 'someone'],
      ['someone', 'vhpx'],
      ['vhpx', bot],
      ['timer:github-actions[bot]'],
      ['githubXactionsYbotZ'],
      [''],
      ['vhpx', ''],
    ])
      for (const timerRun of ['', '12'])
        assert.equal(start(actor, { by, timerRun }), 1, `${actor}/${by}`);
    for (const attempt of ['2', ''])
      assert.equal(start('vhpx', { attempt }), 1, `attempt ${attempt}`);
    assert.equal(start(bot, { timerRun: '12', attempt: '2' }), 1);
  }
});

test('a timed start is proven before new code runs and again right before the upload', () => {
  const admission = steps(jobs['rn-admission']);
  const admit = named(
    jobs['rn-admission'],
    'Require the approved state of the timer'
  );
  assert.equal(admit.if, "inputs.timer_run != ''");
  assert.match(admit.run, /cli\.mjs" admit$/m);
  const before = admission.slice(0, admission.indexOf(admit));
  // Only the account check, the shape of the commit and the checkout.
  assert.equal(before.length, 3);
  assert.doesNotMatch(code({ steps: before }), /node |bun /);
  for (const platform of platforms) {
    const job = jobs[`rn-deliver-${platform}`];
    const wait = named(job, 'Wait for the fresh go of the timer');
    assert.equal(wait.if, "inputs.timer_run != ''");
    assert.match(wait.run, /cli\.mjs" confirm$/m);
    assert.equal(wait['continue-on-error'], undefined);
    assert.equal(wait.env.PLATFORM, platform);
    const next = job.steps[job.steps.indexOf(wait) + 1];
    assert.equal(next.id, 'deliver');
    assert.equal(next.if, 'inputs.upload');
    assert.deepEqual(
      job.steps.filter((step) => /react-native-store\.mjs/.test(step.run)),
      [next]
    );
  }
});

test('the check always comes from the approved commit, the same way', () => {
  const sources = [
    named(jobs['rn-admission'], 'Require the approved state of the timer'),
    ...platforms.map((platform) =>
      named(
        jobs[`rn-deliver-${platform}`],
        'Wait for the fresh go of the timer'
      )
    ),
    named(timer.jobs.upload, 'Decide'),
  ].map(({ run }) =>
    run
      .split('\n')
      .filter((line) => !/cli\.mjs/.test(line))
      .join('\n')
  );
  assert.equal(new Set(sources).size, 1);
  assert.match(sources[0], /^set -euo pipefail\nSTEP_STARTED=/);
  assert.match(sources[0], /git archive "\$approved" scripts\/mobile-dep/);
  for (const job of [timer.jobs.upload, ...guarded.map((id) => jobs[id])])
    assert.doesNotMatch(code(job), /node scripts\/mobile-deployment\/rn-timer/);
});

test('names and values in the workflows equal those the check uses', async () => {
  const known = await facts;
  const {
    DELIVERY_FILE,
    HISTORY_FILES,
    HOLD_FILE,
    HOLD_GO,
    HOLD_VARIABLE,
    TARGETS,
    TIMER_FILE,
    WAIT_STEP,
  } = known;
  for (const file of [TIMER_FILE, HOLD_FILE, ...HISTORY_FILES])
    assert(existsSync(file), file);
  assert.equal(HISTORY_FILES[0], DELIVERY_FILE);
  assert.equal(
    delivery['run-name'],
    'Mobile Internal Delivery (${{ inputs.mode }})'
  );
  for (const workflow of [delivery, store]) {
    // The history finds a platform by the mode at the end of the title.
    assert.match(
      workflow['run-name'],
      /\(\$\{\{ inputs\.mode \}\}\)$|\(\{0\}\)', inputs\.mode\)/
    );
    for (const { mode, job: name, upload } of Object.values(TARGETS)) {
      assert(workflow.on.workflow_dispatch.inputs.mode.options.includes(mode));
      const job = Object.values(workflow.jobs).find(
        (entry) => entry.name === name
      );
      assert(job, name);
      named(job, upload);
    }
  }
  for (const platform of platforms)
    named(jobs[`rn-deliver-${platform}`], WAIT_STEP);
  // The timer finds its old starts by these names.
  const { RECORD_STEP, timerJob } = known;
  for (const platform of platforms)
    assert.equal(
      timer.jobs.upload.name.replace('${{ matrix.platform }}', platform),
      timerJob(platform)
    );
  named(timer.jobs.upload, RECORD_STEP);
  assert(text(timer).includes(`vars.${HOLD_VARIABLE} != ''`));
  assert(code(hold.jobs.read).includes(`"$HOLD" != '${HOLD_GO}'`));
  assert.equal(
    hold.jobs.read.steps[0].env.HOLD,
    `\${{ vars.${HOLD_VARIABLE} }}`
  );
  const { goTitle } = await import('../mobile-deployment/rn-timer/go.mjs');
  const values = { number: 1, platform: 'ios', source: 'abc', delivery_run: 5 };
  assert.equal(
    hold['run-name'].replace(
      /\$\{\{ inputs\.(\w+) \}\}/g,
      (_, name) => values[name]
    ),
    goTitle({ number: 1, platform: 'ios', source: 'abc', deliveryRun: 5 })
  );
});

test('keys exist only where the app is signed or sent', () => {
  const holders = Object.entries(jobs).flatMap(([id, job]) =>
    steps(job)
      .filter((step) => /secrets\./.test(text(step)))
      .map((step) => [id, step.name])
  );
  assert.deepEqual(holders, [
    ['rn-deliver-android', 'Sign the Android app'],
    ['rn-deliver-ios', 'Sign and check the iPhone app'],
    ['rn-deliver-ios', 'Deliver to the internal TestFlight group'],
  ]);
  // Its own token, so that the switch of the delivery affects nothing else.
  assert.deepEqual([...new Set(text(delivery).match(/secrets\.\w+/g))].sort(), [
    'secrets.MOBILE_RN_APPLE_PROFILE',
    'secrets.MOBILE_RN_DELIVERY_CI_TOKEN',
  ]);
  for (const [id, job] of Object.entries(jobs)) {
    const deliver = id.startsWith('rn-deliver-');
    const { environment, permissions } = job;
    assert.equal(environment, deliver ? 'mobile-store-beta' : undefined, id);
    assert.equal(permissions['id-token'], deliver ? 'write' : undefined, id);
    assert.equal(
      permissions.contents,
      id === 'rn-allocate' ? 'write' : 'read',
      id
    );
    assert.equal(
      permissions.actions === 'write',
      id === 'rn-clean-up',
      `${id} may not start or stop runs`
    );
    assert.equal(job.secrets, undefined, id);
  }
  assert.doesNotMatch(text(timer) + text(hold), /secrets|id-token|environment/);
});

test('a refused key request names the token to renew', () => {
  for (const platform of platforms) {
    const step = named(
      jobs[`rn-deliver-${platform}`],
      'Explain a refused key request'
    );
    assert.match(step.if, /^failure\(\) && /);
    assert.match(step.if, /steps\.sign\.outcome == 'failure'/);
    const { stdout } = bash(step.run);
    assert.match(stdout, /^::error title=[^\n]*expired[^\n]*90 days/);
    assert.match(stdout, /MOBILE_RN_DELIVERY_CI_TOKEN/);
  }
});

test('the app is built, tested and signed as the store workflow does it', () => {
  // Jobs that exist twice must not drift apart.
  const plain = (steps) =>
    steps
      .filter(
        ({ name }) =>
          ![
            'Require a release account',
            'Require one attempt for the whole run',
            'Wait for the fresh go of the timer',
            'Explain a refused key request',
            'Write the receipt',
          ].includes(name)
      )
      .map(({ name, id, ...step }) => {
        const copy = structuredClone(step);
        if (copy.env) {
          delete copy.env.MOBILE_DEPLOYMENT_CI_TOKEN;
          delete copy.env.TESTFLIGHT_INTERNAL_GROUP_NAME;
        }
        if (copy.run?.startsWith('node --test ')) copy.run = 'node --test';
        return [name, copy];
      });
  for (const id of ['rn-allocate', 'rn-qualify', 'rn-clean-up'])
    assert.deepEqual(plain(steps(jobs[id])), plain(steps(store.jobs[id])), id);
  const suite = (workflow) =>
    named(
      workflow.jobs['rn-qualify'],
      'Exercise the delivery guards without credentials'
    ).run.split(' ');
  for (const file of suite(store)) assert(suite(delivery).includes(file), file);
  for (const id of ['rn-compile', 'rn-deliver-android', 'rn-deliver-ios']) {
    const other = new Map(plain(steps(store.jobs[id])));
    const own = plain(steps(jobs[id]));
    for (const [name, step] of own) {
      const twin = other.get(name);
      assert(twin, `${id}: ${name}`);
      if (/^Compile without/.test(name))
        assert.equal(
          twin.run.replace(/^\s*echo "attempt=.*\n?/m, '').trim(),
          step.run.trim()
        );
      else assert.deepEqual(step, twin, `${id}: ${name}`);
    }
    assert.deepEqual(jobs[id].env, store.jobs[id].env, id);
    assert.equal(jobs[id]['runs-on'], store.jobs[id]['runs-on'], id);
  }
});

test('both workflows that can deliver the app share one queue', () => {
  for (const { name, concurrency } of [store, delivery]) {
    assert.equal(
      concurrency.group.replace('${{ github.workflow }}', name),
      'Mobile Store Deployment-${{ github.ref }}'
    );
    assert.equal(concurrency['cancel-in-progress'], false);
  }
});

test('the timer runs by schedule only, one platform after the other', () => {
  assert.deepEqual(timer.on, { schedule: [{ cron: '10 1-21/4 * * *' }] });
  const { upload } = timer.jobs;
  assert.deepEqual(Object.keys(timer.jobs), ['upload']);
  // A stop on one platform leaves the other alone.
  assert.equal(upload.strategy['fail-fast'], false);
  assert.equal(upload.strategy['max-parallel'], 1);
  assert.deepEqual(upload.strategy.matrix.platform, platforms);
  assert.match(upload.if, /github\.run_attempt == 1/);
  assert.equal(timer.concurrency['cancel-in-progress'], false);
  assert.deepEqual(timer.permissions, {});
  assert.deepEqual(upload.permissions, {
    actions: 'write',
    checks: 'read',
    contents: 'read',
    'pull-requests': 'read',
  });
  // The record is stored before the start, and each step needs the one before.
  assert.deepEqual(
    upload.steps.slice(2).map(({ name, if: when }) => [name, when]),
    [
      ['Decide', undefined],
      ['Record the start', "steps.decide.outputs.record != ''"],
      ['Start the delivery once', "steps.decide.outputs.record != ''"],
      [
        'Give the fresh go and note the result',
        "steps.start.outputs.run != ''",
      ],
    ]
  );
});

test('each timed hour starts a new period with time left for an upload', async () => {
  const { HOURS_LEFT_FOR_START, hoursLeftInDay, periodOf } = await facts;
  const [, minute, from, to, step] = /^(\d+) (\d+)-(\d+)\/(\d+) /.exec(
    timer.on.schedule[0].cron
  );
  const periods = new Set();
  for (let hour = Number(from); hour <= Number(to); hour += Number(step)) {
    const time = Date.UTC(2027, 0, 5, hour, Number(minute));
    periods.add(periodOf(time).name);
    assert(hoursLeftInDay(time) >= HOURS_LEFT_FOR_START, `${hour} UTC`);
  }
  assert.equal(periods.size, 6);
});

test('the hold run says yes to the exact value only and can do nothing else', () => {
  assert.deepEqual(hold.permissions, {});
  assert.deepEqual(Object.keys(hold.jobs), ['read']);
  const { read: job } = hold.jobs;
  assert.deepEqual(job.permissions, {});
  assert.equal(job.steps.length, 1);
  const [step] = job.steps;
  const answer = (HOLD) =>
    bash(step.run, { HOLD, GITHUB_STEP_SUMMARY: '/dev/null' }).status;
  assert.equal(answer('upload-approved-app'), 0);
  for (const value of [
    '',
    'off',
    'Upload-Approved-App',
    'upload-approved-app ',
    'upload-approved-app\n',
    '*',
  ])
    assert.equal(answer(value), 1, text(value));
  assert.match(job.if, /github\.run_attempt == 1/);
  assert.match(job.if, /github\.ref == 'refs\/heads\/main'/);
});

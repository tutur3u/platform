// Mobile store releases start from main without an operator, one at a time,
// and review retries never run beside a release or another retry.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {
  assertMobileStoreReleaseTriggerCannotPublish,
} = require('./mobile-store-release-trigger-policy');
const { readWorkflow, workflowsDir } = require('./workflow-yaml-test-helper');

const stores = readWorkflow('mobile-deploy-stores.yaml');
const queue = readWorkflow('mobile-testflight-review-queue.yaml');
const TRIGGER = 'mobile-store-release-trigger.yaml';
const triggerSource = fs.readFileSync(path.join(workflowsDir, TRIGGER), 'utf8');
const trigger = readWorkflow(TRIGGER);

const renderGroup = (group, mode) =>
  group.replace(/\$\{\{(.*?)\}\}/gu, (_, code) =>
    String(
      vm.runInNewContext(code, {
        github: { workflow: 'Mobile Store Deployment', ref: 'refs/heads/main' },
        inputs: mode === undefined ? {} : { mode },
      })
    )
  );

test('every store mode shares one serialized concurrency group', () => {
  const { concurrency } = stores;
  assert.equal(concurrency['cancel-in-progress'], false);
  assert.equal(concurrency.queue, 'max');
  // A review retry and a release must never submit the same build together.
  const release = renderGroup(concurrency.group, 'release');
  for (const mode of [
    'retry_ios_review',
    'release_ios_internal',
    'macos_listing',
    undefined,
  ]) {
    assert.equal(renderGroup(concurrency.group, mode), release, String(mode));
  }
});

// Allocation writes the shared ledger, so admission must succeed first.
test('a release run allocates only after its admission succeeds', () => {
  const allocate = stores.jobs['allocate-app-version'];
  assert.ok(allocate.needs.includes('release-admission'));
  const evaluate = (admission) =>
    Function(
      'github',
      'needs',
      'inputs',
      `return (${allocate.if.replace(
        /needs\.([a-z-]+)/gu,
        (_, job) => `needs['${job}']`
      )});`
    )(
      { event_name: 'workflow_dispatch', ref: 'refs/heads/main' },
      {
        'check-ci': { outputs: { should_run: 'true' } },
        'release-admission': { result: admission },
        'mobile-store-publish-gate': { outputs: { publish: 'true' } },
      },
      { mode: 'release' }
    );
  assert.equal(evaluate('success'), true);
  for (const admission of ['failure', 'skipped', 'cancelled'])
    assert.equal(evaluate(admission), false, admission);
});

function runQueueStep(runs, { visibleAfter = 1 } = {}) {
  const step = queue.jobs.dispatch.steps.find(
    (item) => item.name === 'Dispatch review retry on main'
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-queue-'));
  const log = path.join(dir, 'calls.log');
  const listing = path.join(dir, 'runs.json');
  fs.writeFileSync(listing, JSON.stringify({ workflow_runs: runs }));
  // A fake gh: a listing applies the step's own --jq filter to the fixture
  // runs with jq; a POST is recorded.
  fs.writeFileSync(
    path.join(dir, 'gh'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$*" >> "$FAKE_LOG"',
      // A POST lists a new retry run after FAKE_VISIBLE_AFTER further reads.
      'if [[ "$*" == *"-X POST"* ]]; then',
      '  echo "$FAKE_VISIBLE_AFTER" > "$FAKE_RUNS.pending"',
      '  exit 0',
      'fi',
      'if [ -f "$FAKE_RUNS.pending" ]; then',
      '  left=$(($(cat "$FAKE_RUNS.pending") - 1))',
      '  if [ "$left" -le 0 ]; then',
      '    jq \'.workflow_runs = [{"id": 9999, "status": "queued", "event": "workflow_dispatch", "display_title": "Mobile Store Deployment (retry_ios_review)"}] + .workflow_runs\' "$FAKE_RUNS" > "$FAKE_RUNS.next"',
      '    mv "$FAKE_RUNS.next" "$FAKE_RUNS"',
      '    rm "$FAKE_RUNS.pending"',
      '  else',
      '    echo "$left" > "$FAKE_RUNS.pending"',
      '  fi',
      'fi',
      // Retry polling sleeps are not waited on.
      'true',
      'args=("$@")',
      'for ((i = 0; i < ${#args[@]}; i++)); do',
      '  if [ "${args[$i]}" = --jq ]; then',
      '    exec jq -r "${args[$((i + 1))]}" "$FAKE_RUNS"',
      '  fi',
      'done',
      'echo "unexpected gh call: $*" >&2',
      'exit 3',
    ].join('\n'),
    { mode: 0o755 }
  );
  // `sleep` is stubbed so the visibility wait runs instantly.
  fs.writeFileSync(path.join(dir, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', {
    mode: 0o755,
  });
  const result = spawnSync('bash', ['-e', '-c', step.run], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_LOG: log,
      FAKE_RUNS: listing,
      FAKE_VISIBLE_AFTER: String(visibleAfter),
      TESTFLIGHT_EXTERNAL_BETA_GROUPS: 'External',
      GH_TOKEN: 'unused',
    },
  });
  const calls = fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').trim().split('\n')
    : [];
  fs.rmSync(dir, { recursive: true, force: true });
  return {
    result,
    listings: calls.filter((c) => !c.includes('-X POST')),
    posts: calls.filter((c) => c.includes('-X POST')),
  };
}

const storeRun = (status, mode, event = 'workflow_dispatch') => ({
  status,
  event,
  display_title: `Mobile Store Deployment (${mode})`,
});

test('the review queue reads one listing and dispatches when nothing is in flight', () => {
  const { result, listings, posts } = runQueueStep([
    storeRun('completed', 'retry_ios_review'),
    storeRun('completed', 'release'),
    storeRun('in_progress', 'macos_listing'),
    storeRun('queued', 'release', 'push'),
  ]);
  assert.equal(result.status, 0, result.stderr);
  // Every read is one status-free snapshot: a run changing status between
  // per-status reads could be missed by every one of them.
  for (const listing of listings) {
    assert.match(listing, /mobile-deploy-stores\.yaml\/runs\?/u);
    assert.match(listing, /[?&]event=workflow_dispatch(&|$)/u);
    assert.match(listing, /[?&]branch=main(&|$)/u);
    assert.doesNotMatch(listing, /[?&]status=/u);
  }
  assert.equal(posts.length, 1);
  assert.match(posts[0], /inputs\[mode\]=retry_ios_review/u);
});

test('the review queue holds its slot until the new retry is listed', () => {
  const waited = runQueueStep([storeRun('completed', 'retry_ios_review')], {
    visibleAfter: 4,
  });
  assert.equal(waited.result.status, 0, waited.result.stderr);
  assert.equal(waited.posts.length, 1);
  // The in-flight read, the newest-retry read, then four polls: the retry is
  // listed on the fourth.
  assert.equal(waited.listings.length, 2 + 4);

  const invisible = runQueueStep([], { visibleAfter: 1_000 });
  assert.notEqual(invisible.result.status, 0);
  assert.match(invisible.result.stderr, /not listed yet/u);
  assert.equal(invisible.posts.length, 1);
});

test('review queue invocations decide one at a time and never cancel', () => {
  assert.deepEqual(queue.concurrency, {
    group: 'mobile-testflight-review-queue',
    'cancel-in-progress': false,
    queue: 'max',
  });
});

test('the review queue skips while a retry or a release is in flight', () => {
  for (const status of [
    'queued',
    'in_progress',
    'waiting',
    'pending',
    'requested',
  ]) {
    for (const mode of [
      'retry_ios_review',
      'release',
      'release_ios_internal',
    ]) {
      const { result, posts } = runQueueStep([
        storeRun('completed', 'release'),
        storeRun(status, mode),
      ]);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(posts, [], `${status} ${mode}`);
    }
  }
});

test('an unreadable listing never dispatches a retry', () => {
  const { result, posts } = runQueueStep('not a run list');
  assert.notEqual(result.status, 0);
  assert.deepEqual(posts, []);
});

test('the release trigger workflow passes its policy', () => {
  assertMobileStoreReleaseTriggerCannotPublish(trigger, triggerSource);
});

test('a failed or timed-out trigger run names the manual release command', () => {
  const last = trigger.jobs.release.steps.at(-1);
  assert.equal(last.if, 'failure() || cancelled()');
  const { stdout, status } = spawnSync('bash', ['-e', '-c', last.run], {
    encoding: 'utf8',
  });
  assert.equal(status, 0);
  assert.match(
    stdout,
    /^::error title=[^:]+::.*gh workflow run mobile-deploy-stores\.yaml --repo tutur3u\/platform --ref main -f mode=release -f source_sha=CHECKED_FULL_SHA$/mu
  );
  const { inputs } = stores.on.workflow_dispatch;
  assert.equal(inputs.source_sha.type, 'string');
  assert.ok(inputs.mode.options.includes('release'));
  for (const [name, input] of Object.entries(inputs))
    assert.ok(name === 'mode' || input.required !== true, name);
});

test('the trigger reads the store workflow by the names it defines', async () => {
  const names = await import('../mobile-deployment/store-release-trigger.mjs');
  assert.equal(stores.jobs['release-admission'].name, names.ADMISSION_JOB);
  assert.equal(
    vm.runInNewContext(stores['run-name'].replace(/^\$\{\{|\}\}$/gu, ''), {
      github: { event_name: 'workflow_dispatch' },
      inputs: { mode: 'release', source_sha: 'a'.repeat(40) },
      format: (text, ...values) =>
        text.replace(/\{(\d+)\}/gu, (_, i) => values[i]),
    }),
    `Mobile Store Deployment ${'a'.repeat(40)} (release)`
  );
});

// A rerun or a manual release repeats no finished upload: each store job asks its
// store for the ledger build first, and uploads only when it is missing.
test('each store upload is skipped when the store already has the build', () => {
  const step = (job, name) => {
    const index = stores.jobs[job].steps.findIndex(
      (item) => item.name === name
    );
    assert.notEqual(index, -1, `${job}: ${name}`);
    return { index, ...stores.jobs[job].steps[index] };
  };
  for (const [job, check, command, upload] of [
    [
      'publish-ios-testflight',
      'Check App Store Connect for this build',
      /apple-guard\.mjs IOS "\$LEDGER_VERSION" "\$LEDGER_BUILD"/u,
      'Upload iOS IPA to TestFlight',
    ],
    [
      'publish-android-internal',
      'Check for an existing Google Play internal build',
      /play-beta\.mjs --check/u,
      'Publish Android App Bundle to Google Play internal',
    ],
  ]) {
    const guard = step(job, check);
    assert.match(guard.run, command);
    const publish = step(job, upload);
    assert.ok(guard.index < publish.index);
    assert.match(
      String(publish.if),
      new RegExp(`steps\\.${guard.id}\\.outputs\\.[a-z_]+ != 'true'`, 'u')
    );
  }
});

test('every widening of the release trigger is refused', () => {
  const job = (w) => w.jobs.release;
  const step = (w, name) => job(w).steps.find((item) => item.name === name);
  const RELEASE = 'Release the tip when it is due';
  const HAND = 'Show how to start the release by hand';
  const CHECKOUT = 'Check out main';
  const dropTerm = (term) => (w) => {
    job(w).if = String(job(w).if).replace(`${term} &&`, '');
  };
  const mutations = {
    'checkout of the triggering SHA': (w) => {
      step(w, CHECKOUT).with.ref = '${{ github.event.workflow_run.head_sha }}';
    },
    'checkout that keeps credentials': (w) => {
      delete step(w, CHECKOUT).with['persist-credentials'];
    },
    'checkout without the trust gate': (w) => {
      delete step(w, CHECKOUT).if;
    },
    'an artifact download': (w) =>
      job(w).steps.splice(2, 0, {
        name: 'Download',
        if: "steps.trigger.outputs.trusted == 'true'",
        uses: 'actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093',
      }),
    'an extra run step': (w) =>
      job(w).steps.push({
        name: 'More',
        run: 'gh workflow run mobile-deploy-stores.yaml',
      }),
    'release step running another script': (w) => {
      step(w, RELEASE).run =
        'node scripts/mobile-deployment/store-release-trigger.mjs --force';
    },
    'a failure without the manual command': (w) => {
      job(w).steps.pop();
    },
    'a manual command step that runs something else': (w) => {
      step(w, HAND).run += '\ngh api user';
    },
    'a manual command step hidden on failure': (w) => {
      step(w, HAND).if = 'success()';
    },
    'release step without the trust gate': (w) => {
      delete step(w, RELEASE).if;
    },
    'release step with an extra env value': (w) => {
      step(w, RELEASE).env.EXTRA = '${{ github.event.workflow_run.head_sha }}';
    },
    'job if without the conclusion': dropTerm(
      "github.event.workflow_run.conclusion == 'success'"
    ),
    'job if without the event': dropTerm(
      "github.event.workflow_run.event == 'push'"
    ),
    'job if without the branch': dropTerm(
      "github.event.workflow_run.head_branch == 'main'"
    ),
    'job if widened with or': (w) => {
      job(w).if = `${job(w).if} || github.event_name == 'workflow_dispatch'`;
    },
    'write permission on contents': (w) => {
      job(w).permissions.contents = 'write';
    },
    'an id-token permission': (w) => {
      job(w).permissions['id-token'] = 'write';
    },
    'workflow-level permissions': (w) => {
      w.permissions = { actions: 'write' };
    },
    'a dispatch trigger': (w) => {
      w.on.workflow_dispatch = null;
    },
    'another upstream workflow': (w) => {
      w.on.workflow_run.workflows.push('Mobile CI');
    },
    'a cancelling concurrency group': (w) => {
      w.concurrency['cancel-in-progress'] = true;
    },
    'a concurrency group shared by every commit': (w) => {
      w.concurrency.group = 'mobile-store-release-trigger';
    },
    'a widened producer': (w) => {
      job(w).steps[0].env.TRUSTED_PRODUCERS = job(
        w
      ).steps[0].env.TRUSTED_PRODUCERS.replace(
        'oxc-check.yaml 410245051 main push success',
        'oxc-check.yaml 410245051 main push,pull_request success'
      );
    },
    'a producer that may fail': (w) => {
      job(w).steps[0].env.TRUSTED_PRODUCERS = job(
        w
      ).steps[0].env.TRUSTED_PRODUCERS.replace(
        'turbo-unit-tests.yaml 137637844 main push success',
        'turbo-unit-tests.yaml 137637844 main push any'
      );
    },
    'an interpolated trust step': (w) => {
      job(w).steps[0].run += '\necho ${{ github.event.workflow_run.head_sha }}';
    },
    'a second job': (w) => {
      w.jobs.extra = { 'runs-on': 'ubuntu-latest', steps: [] };
    },
    'a self-hosted runner': (w) => {
      job(w)['runs-on'] = 'self-hosted';
    },
    'an environment': (w) => {
      job(w).environment = 'mobile-store-beta';
    },
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = structuredClone(trigger);
    mutate(mutated);
    assert.throws(
      () =>
        assertMobileStoreReleaseTriggerCannotPublish(mutated, triggerSource),
      assert.AssertionError,
      label
    );
  }
});

test('secrets, environments, artifacts, approvals and cancels in the source are refused', () => {
  for (const [label, text] of [
    ['dot secret', 'X: ${{ secrets.MOBILE_DEPLOYMENT_CI_TOKEN }}'],
    ['inherited secrets', '    secrets: inherit'],
    ['environment', '    environment: mobile-store-beta'],
    ['artifact download', '    uses: actions/download-artifact@abc'],
    ['artifact API', '    run: gh api repos/x/actions/runs/1/artifacts'],
    ['approval', '    run: gh api repos/x/actions/runs/1/pending_deployments'],
    ['cancel', '    run: gh api -X POST repos/x/actions/runs/1/cancel'],
  ]) {
    assert.throws(
      () =>
        assertMobileStoreReleaseTriggerCannotPublish(
          trigger,
          `${triggerSource}\n${text}\n`
        ),
      assert.AssertionError,
      label
    );
  }
});

test('the trigger script never approves, cancels or forces a release', () => {
  const script = fs.readFileSync(
    path.join(__dirname, '../mobile-deployment/store-release-trigger.mjs'),
    'utf8'
  );
  assert.doesNotMatch(
    script,
    /pending_deployments|\/cancel\b|inputs\[force\]/u
  );
  // Its only write is the release dispatch.
  assert.deepEqual(
    [...script.matchAll(/'-X',\s*'([A-Z]+)'/gu)].map((match) => match[1]),
    ['POST']
  );
});

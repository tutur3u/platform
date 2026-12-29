const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  readWorkflowJobBlock,
  repoRoot,
} = require('./workflow-config-test-helpers.js');

const workflowsDir = path.join(repoRoot, '.github', 'workflows');
const remoteCredentialNames = new Set([
  'TURBO_API',
  'TURBO_REMOTE_CACHE_SIGNATURE_KEY',
  'TURBO_TEAM',
  'TURBO_TOKEN',
  'TURBO_CACHE_GHA_TOKEN',
]);
function readWorkflow(workflowName) {
  return fs.readFileSync(path.join(workflowsDir, workflowName), 'utf8');
}

function listWorkflowFiles() {
  return fs
    .readdirSync(workflowsDir)
    .filter((fileName) => /\.ya?ml$/u.test(fileName))
    .sort();
}

function readStepBlocks(source) {
  const starts = [...source.matchAll(/^\s+- (?:id|name|uses|run):/gmu)].map(
    (match) => match.index
  );

  return starts.map((start, index) =>
    source.slice(start, starts[index + 1] ?? source.length)
  );
}

function isFiniteRoomLifecycleStep(step) {
  const run = step.match(/^\s+run: \|\n([\s\S]*)$/mu)?.[1];
  const command = run
    ?.split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
  const expected = [
    'cd "$RUNNER_TEMP"',
    'bun test \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-empty-lifecycle.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-lifecycle-race.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-recovery.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/restore-room-approvals.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-alarm.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-settings.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-workspace-defaults.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-upskii-native.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-self-capture.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-consent.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-departed-audio.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-transcript-liveness.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-mira-pending.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-mira-share.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-guest-account-ids.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-do-guest-identity.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/attendance-room-erase.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/attendance-directory-spill.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/collaboration-retry-budget.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-retry-budget.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-final-save.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-end-flush.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-end-save-churn.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-end-save-conflict.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-stale-checkpoint.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/whiteboard-room-do.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/whiteboard-room-do-guest-budget.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/whiteboard-room-do-guest-draw.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/whiteboard-room-do-guest-relay.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/whiteboard-worker.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/room-state.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/channel-checkpoint-request.test.ts" \\',
    '"$GITHUB_WORKSPACE/apps/meet-realtime/src/outsider-account-ids.test.ts"',
  ].join('\n');
  return (
    /^\s+- name: Test durable room lifecycle and recovery$/mu.test(step) &&
    /^\s+shell: bash$/mu.test(step) &&
    /^\s+timeout-minutes: 2$/mu.test(step) &&
    command === expected
  );
}

test('finite outside-workspace worker fixtures are distinct from package test tasks', () => {
  const source = readWorkflow('meet-cloudflare.yaml');
  const step = readStepBlocks(source).find((block) =>
    block.includes('- name: Test durable room lifecycle and recovery')
  );
  assert.ok(isFiniteRoomLifecycleStep(step));
  assert.ok(
    !isFiniteRoomLifecycleStep(
      step.replace('$RUNNER_TEMP', 'packages/realtime')
    )
  );
  assert.ok(
    !isFiniteRoomLifecycleStep(
      step.replace('timeout-minutes: 2', 'timeout-minutes: 20')
    )
  );
  assert.ok(!isFiniteRoomLifecycleStep(`${step}        bun run test\n`));
  for (const replacement of [
    'channel-retry-budget.test.ts',
    'collaboration-retry-budget.test.ts',
  ]) {
    assert.ok(
      !isFiniteRoomLifecycleStep(step.replace(replacement, 'unknown.test.ts'))
    );
  }
  assert.ok(
    !isFiniteRoomLifecycleStep(step.replace('shell: bash', 'shell: sh'))
  );
  assert.ok(
    !isFiniteRoomLifecycleStep(
      step.replace('room-do-recovery.test.ts', 'unknown.test.ts')
    )
  );
});

test('step inspection keeps unnamed run commands separate from named metadata tests', () => {
  const steps = readStepBlocks(`
      - name: Check build identity
        run: node --test metadata.test.js
      - run: bun run --cwd packages/types build
      - run: bun run test
        working-directory: packages/realtime
      - uses: ./.github/actions/run-with-turbo-remote-cache
        with:
          command: bun turbo:local run test --filter=@tuturuuu/realtime
  `);
  assert.equal(steps.length, 4);
  assert.doesNotMatch(steps[0], /bun run/);
  assert.match(steps[2], /bun run test/);
  assert.doesNotMatch(steps[2], /run-with-turbo-remote-cache/);
});

function readCacheKeyFields(step) {
  const lines = step.split('\n');
  const start = lines.findIndex((line) => /^\s*with:\s*$/u.test(line));
  if (start < 0) return '';
  const withIndent = lines[start].match(/^ */u)[0].length;
  const fields = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const indent = line.match(/^ */u)[0].length;
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (indent <= withIndent) break;
    if (!/^\s*(?:key|restore-keys):/u.test(line)) continue;
    fields.push(line);
    // Include block scalars and folded/quoted continuations, stopping at the
    // next sibling field or the end of this step's with mapping.
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const next = lines[cursor];
      if (
        next.trim() &&
        !next.trimStart().startsWith('#') &&
        next.match(/^ */u)[0].length <= indent
      )
        break;
      fields.push(next);
      index = cursor;
    }
  }
  return fields.join('\n');
}

test('cache key extraction covers every field and continuation without later job env', () => {
  const step = `      - uses: actions/cache/restore@v6
        with:
          path: tmp/cache
          key: >-
            cache-
            \${{ github.run_id }}
          restore-keys: |
            cache-\${{ github.run_attempt }}-
          key: second-\${{ github.run_id }}
  next-job:
    env:
      KEY: \${{ github.run_id }}
      key: unrelated-job-value
    steps:
      - run: echo ignored`;
  const fields = readCacheKeyFields(step);
  assert.match(fields, /github\.run_id/u);
  assert.match(fields, /github\.run_attempt/u);
  assert.match(fields, /second-/u);
  assert.doesNotMatch(
    fields,
    /KEY:|unrelated-job-value|next-job|echo ignored/u
  );
  assert.equal(readCacheKeyFields('      - uses: actions/cache@v6'), '');
  assert.doesNotMatch(
    readCacheKeyFields(
      step
        .replaceAll('github.run_id', 'runner.os')
        .replaceAll('github.run_attempt', 'runner.arch')
    ),
    /github\.(?:run_id|run_attempt)/u
  );
});

function findBroadEnvCredentials(source) {
  const lines = source.split('\n');
  const violations = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const indent = line.match(/^ */u)[0].length;

    if (indent > 4 || line.trim() !== 'env:') {
      continue;
    }

    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const candidate = lines[cursor];
      const candidateIndent = candidate.match(/^ */u)[0].length;

      if (candidate.trim() && candidateIndent <= indent) {
        break;
      }

      const key = candidate.trim().match(/^([A-Z0-9_]+):/u)?.[1];
      if (key && remoteCredentialNames.has(key)) {
        violations.push(`${key} at line ${cursor + 1}`);
      }
    }
  }

  return violations;
}

test('all locked Next.js packages bypass the dependency release-age delay', () => {
  const bunfig = fs.readFileSync(path.join(repoRoot, 'bunfig.toml'), 'utf8');
  const lockfile = fs.readFileSync(path.join(repoRoot, 'bun.lock'), 'utf8');
  const nextPackages = new Set(['next']);

  for (const match of lockfile.matchAll(/"(@next\/[^"@]+)(?:@[^"]*)?"/gu)) {
    nextPackages.add(match[1]);
  }

  for (const packageName of nextPackages) {
    assert.match(
      bunfig,
      new RegExp(`^  "${packageName.replaceAll('/', '\\/')}",$`, 'mu'),
      `${packageName} must bypass the release-age delay`
    );
  }
});

test('trusted AI SDK and next-intl packages bypass the release-age delay', () => {
  const bunfig = fs.readFileSync(path.join(repoRoot, 'bunfig.toml'), 'utf8');
  const lockfile = fs.readFileSync(path.join(repoRoot, 'bun.lock'), 'utf8');
  const trustedPackages = new Set([
    'ai',
    'next-intl',
    'next-intl-swc-plugin-extractor',
    'use-intl',
  ]);

  for (const match of lockfile.matchAll(
    /^\s+"[^"]+": \["(@ai-sdk\/[^@"]+)@/gmu
  )) {
    trustedPackages.add(match[1]);
  }

  for (const packageName of trustedPackages) {
    assert.match(
      bunfig,
      new RegExp(`^  "${packageName.replaceAll('/', '\\/')}",$`, 'mu'),
      `${packageName} must bypass the release-age delay`
    );
  }
});

test('trusted Lucide and Cloudflare packages bypass the release-age delay', () => {
  const bunfig = fs.readFileSync(path.join(repoRoot, 'bunfig.toml'), 'utf8');
  const lockfile = fs.readFileSync(path.join(repoRoot, 'bun.lock'), 'utf8');
  const trustedPackages = new Set(['miniflare', 'workerd', 'wrangler']);

  for (const match of lockfile.matchAll(
    /^\s+"[^"]+": \["((?:@cloudflare\/|@lucide\/|lucide-)[^@"]+)@/gmu
  )) {
    trustedPackages.add(match[1]);
  }

  for (const packageName of trustedPackages) {
    assert.match(
      bunfig,
      new RegExp(`^  "${packageName.replaceAll('/', '\\/')}",$`, 'mu'),
      `${packageName} must bypass the release-age delay`
    );
  }
});

test('Turbo hashes output inputs without treating credentials as task env', () => {
  const turbo = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'turbo.json'), 'utf8')
  );

  for (const credential of remoteCredentialNames) {
    assert.ok(!turbo.globalPassThroughEnv.includes(credential));
  }

  assert.deepEqual(turbo.tasks.transit.dependsOn, ['^transit']);
  assert.deepEqual(turbo.tasks.test.dependsOn, ['transit']);
  assert.ok(turbo.tasks.test.outputs.includes('coverage/**'));

  for (const taskName of ['build', 'build:docker']) {
    const task = turbo.tasks[taskName];
    assert.ok(task.env.includes('NEXT_PUBLIC_*'));
    assert.ok(task.env.includes('VERCEL_ENV'));
    assert.ok(!task.env.includes('PLATFORM_BUILD_DEPLOYMENT_STAMP'));
    assert.ok(!task.env.includes('PLATFORM_BUILD_DEPLOYMENT_URL'));
    assert.ok(task.outputs.includes('.output/**'));
    assert.ok(task.outputs.includes('*.tsbuildinfo'));
  }

  for (const control of [
    'DOCKER_WEB_BUILD_CPUS',
    'DOCKER_WEB_BUILD_MAX_PARALLELISM',
    'DOCKER_WEB_BUILD_MEMORY',
    'DOCKER_WEB_NODE_MAX_OLD_SPACE_SIZE',
    'DOCKER_WEB_TURBO_CONCURRENCY',
    'NODE_OPTIONS',
  ]) {
    assert.ok(turbo.tasks['build:docker'].passThroughEnv.includes(control));
  }
});

test('workflow remote-cache credentials stay narrow and untrusted jobs get none', () => {
  const trustedOnly = new Set([
    ...listWorkflowFiles().filter((fileName) =>
      /^release-.+-package\.yaml$/u.test(fileName)
    ),
  ]);

  for (const workflowName of listWorkflowFiles()) {
    const workflow = readWorkflow(workflowName);

    assert.deepEqual(
      findBroadEnvCredentials(workflow),
      [],
      `${workflowName} has workflow/job-scoped Turbo credentials`
    );
    assert.doesNotMatch(
      workflow,
      /(?:echo|printf)[^\n]*TURBO_(?:TOKEN|CACHE_GHA_TOKEN|TEAM|API|REMOTE_CACHE_SIGNATURE_KEY)[^\n]*GITHUB_ENV/iu,
      `${workflowName} must not persist remote credentials through GITHUB_ENV`
    );

    assert.doesNotMatch(
      workflow,
      /\b(?:TURBO_CACHE_GHA_TOKEN|TURBO_REMOTE_CACHE_SIGNATURE_KEY)\b/u,
      workflowName
    );
    for (const line of workflow.split('\n')) {
      if (
        !line.includes('token:') ||
        !/secrets\.TURBO_(?:TOKEN|CACHE_GHA_TOKEN)\b/u.test(line)
      ) {
        continue;
      }

      assert.match(
        line,
        /github\.actor != 'dependabot\[bot\]'/u,
        `${workflowName} must not expose a cache token to Dependabot`
      );

      if (trustedOnly.has(workflowName)) {
        assert.doesNotMatch(
          workflow.slice(0, workflow.indexOf('\njobs:')),
          /\bpull_request\b/u,
          `${workflowName} must not expose an unconditional cache token to PR jobs`
        );
        continue;
      }

      assert.match(line, /github\.event_name != 'pull_request'/u, workflowName);
      assert.match(line, /refs\/heads\/main/u, workflowName);
    }
  }
});

test('id-first checkout steps isolate shell commands from action inputs', () => {
  const steps = readStepBlocks(`
      - id: reset_checkout
        run: echo reset
      - id: verify
        uses: ./verify
        with:
          unit-command: bun run type-check:cloudflare
  `);
  assert.equal(steps.length, 2);
  assert.match(steps[0], /run: echo reset/);
  assert.doesNotMatch(steps[0], /unit-command/);
  assert.match(steps[1], /unit-command/);
});

test('cacheable JavaScript workflow commands use the remote-cache wrapper', () => {
  const stableStep = `      - name: Test the app and its pages and package them unsigned
        working-directory: \${{ runner.temp }}/stable/apps/desktop/app
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: 'false'
        run: |
          set -euo pipefail
          test "$(bun --version)" = 1.5.0
          test "$(node -p "require('./package.json').devDependencies.electron")" = 45.8.2
          bun install --frozen-lockfile --ignore-scripts
          (cd pages && bun install --frozen-lockfile --ignore-scripts && bun run verify)
          bun run verify
          node "$GITHUB_WORKSPACE/tools/scripts/desktop-stable/news.mjs" "$RUNNER_TEMP/stable"
          bun run build
          bun run build:pages
          node "$GITHUB_WORKSPACE/tools/scripts/desktop-stable/licences.mjs"
          node_modules/.bin/electron-builder --config packaging/electron-builder.json --mac dir --arm64 --publish never -c.electronDist="$RUNNER_TEMP/electron-dist"
`;
  // Built outside the workspace, from a commit that may not reach a shared cache.
  const devStep = `      - name: Build the app and its pages and package them unsigned
        working-directory: \${{ runner.temp }}/dev/apps/desktop/app
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: 'false'
        run: |
          set -euo pipefail
          test "$(bun --version)" = 1.5.0
          test "$(node -p "require('./package.json').devDependencies.electron")" = 45.8.2
          bun install --frozen-lockfile --ignore-scripts
          bun run build
          bun run build:pages
          node_modules/.bin/electron-builder --config packaging/electron-builder.json --mac dir --arm64 --publish never -c.electronDist="$RUNNER_TEMP/electron-dist"
`;
  let matches = 0;
  for (const workflowName of listWorkflowFiles()) {
    for (const step of readStepBlocks(readWorkflow(workflowName))) {
      if (
        (workflowName === 'desktop-stable-one-off.yaml' &&
          step === stableStep) ||
        (workflowName === 'desktop-dev-sign.yaml' && step === devStep)
      ) {
        matches++;
        continue;
      }
      // Qualify the cache Worker cold without depending on its own artifacts.
      if (
        !/^\s+run:/mu.test(step) ||
        (workflowName === 'turbo-cache-cloudflare.yaml' &&
          step
            .trim()
            .split('\n')
            .map((line) => line.trim())
            .join('\n') ===
            [
              '- name: Build the explicitly requested read-write candidate',
              "if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.cache_mode == 'read-write'",
              'run: bun run build',
              'working-directory: apps/turbo-cache',
              'env:',
              "TURBO_CACHE_BUILD_MODE: 'read-write'",
            ].join('\n')) ||
        (workflowName === 'turbo-cache-cloudflare.yaml' &&
          /^\s+- name: Build the Worker without restoring compiled artifacts\n\s+run: bun run build\n\s+working-directory: apps\/turbo-cache\s*$/u.test(
            step
          ))
      ) {
        continue;
      }
      assert.doesNotMatch(
        step,
        /\bbun turbo:local run (?:build|test|type-check)\b/u,
        `${workflowName} has an unwrapped Turbo task`
      );
      assert.doesNotMatch(
        step,
        /\bbun(?: run)? (?:build|type-check)(?=[:\s])/u,
        `${workflowName} has an unwrapped cacheable root task`
      );
      if (!isFiniteRoomLifecycleStep(step)) {
        assert.doesNotMatch(
          step,
          /\bbun(?: run)? test(?=\s)/u,
          `${workflowName} has an unwrapped cacheable test task`
        );
      }
      assert.doesNotMatch(
        step,
        /\bbun run --filter[^\n]*\b(?:build|test|type-check)\b/u,
        `${workflowName} has an unwrapped filtered workspace task`
      );
      assert.doesNotMatch(
        step,
        /\bvercel build\b/u,
        `${workflowName} has an unwrapped Vercel build`
      );
    }
  }
  assert.equal(
    matches,
    2,
    'Expected one isolated build step for Stable and Dev'
  );
});

test('package release caches and tarball handoffs follow the release policy', () => {
  const releaseWorkflows = listWorkflowFiles().filter(
    (fileName) =>
      /^release-.+-package\.yaml$/u.test(fileName) &&
      fileName !== 'release-sdk-package.yaml'
  );
  assert.equal(releaseWorkflows.length, 15);

  for (const workflowName of releaseWorkflows) {
    const workflow = readWorkflow(workflowName);
    const wrapperSteps = readStepBlocks(workflow).filter((step) =>
      /uses: \.\/\.github\/actions\/run-with-turbo-remote-cache/u.test(step)
    );

    for (const step of wrapperSteps) {
      assert.match(step, /--concurrency=4/u, workflowName);
    }

    assert.match(workflow, /npm pack --ignore-scripts --pack-destination/u);
    assert.doesNotMatch(workflow, /npm pack --pack-destination/u);

    const uploadSteps = readStepBlocks(workflow).filter((step) =>
      /uses: actions\/upload-artifact@/u.test(step)
    );
    assert.equal(uploadSteps.length, 1, workflowName);
    assert.match(uploadSteps[0], /path: .*\/\*\.tgz/u, workflowName);
    assert.match(uploadSteps[0], /retention-days: 1/u, workflowName);
    assert.match(uploadSteps[0], /if-no-files-found: error/u, workflowName);
    assert.match(uploadSteps[0], /compression-level: 0/u, workflowName);
  }

  for (const [workflowName, workspace] of [
    ['release-devbox-package.yaml', '@tuturuuu/devbox'],
    ['release-internal-api-package.yaml', '@tuturuuu/internal-api'],
  ]) {
    assert.match(
      readWorkflow(workflowName),
      new RegExp(
        `command: bun turbo:local run build[^\\n]*--filter=${workspace}`
      ),
      `${workflowName} must prepare lifecycle build output before script-free packing`
    );
  }
});

test('Actions caches use stable platform keys and mobile caches omit outputs', () => {
  for (const workflowName of listWorkflowFiles()) {
    for (const step of readStepBlocks(readWorkflow(workflowName))) {
      if (!/uses: actions\/cache(?:\/restore|\/save)?@/u.test(step)) {
        continue;
      }

      const keyFields = readCacheKeyFields(step);
      assert.notEqual(
        keyFields,
        '',
        `${workflowName} must declare cache key fields`
      );
      assert.doesNotMatch(
        keyFields,
        /github\s*\.\s*(?:run_id|run_attempt)/u,
        workflowName
      );
      if (
        workflowName === 'e2e-tests.yaml' &&
        /key: \$\{\{ (matrix\.cache_key|needs\.relevance\.outputs\.inventory_key) \}\}/u.test(
          keyFields
        )
      ) {
        const { fingerprint, DEFAULT_MATRIX } = require('./e2e-result-plan');
        const platform = { os: 'Linux', arch: 'X64', image: 'test' };
        const key = fingerprint([], DEFAULT_MATRIX[0], platform);
        assert.notEqual(
          key,
          fingerprint([], DEFAULT_MATRIX[0], { ...platform, os: 'Windows' })
        );
        assert.notEqual(
          key,
          fingerprint([], DEFAULT_MATRIX[0], { ...platform, arch: 'ARM64' })
        );
        assert.notEqual(
          key,
          fingerprint([], DEFAULT_MATRIX[0], { ...platform, image: 'new' })
        );
        continue;
      }
      assert.match(
        keyFields,
        /runner\.os/u,
        `${workflowName} cache key needs OS`
      );
      assert.match(
        keyFields,
        /runner\.arch/u,
        `${workflowName} cache key needs arch`
      );

      if (workflowName.startsWith('mobile')) {
        assert.doesNotMatch(
          step,
          /apps\/mobile\/(?:build|\.dart_tool)|\.(?:aab|apk|ipa)\b/u,
          `${workflowName} must cache dependencies, not final outputs`
        );
      }
    }
  }
});

test('manual BuildKit GHA cache jobs expose the pinned runtime context', () => {
  const runtimeAction =
    /crazy-max\/ghaction-github-runtime@04d248b84655b509d8c44dc1d6f990c879747487 # v4\.0\.0/u;

  for (const [workflowName, jobName] of [
    ['docker-setup-check.yaml', 'verify'],
    ['e2e-tests.yaml', 'prepare-e2e-images'],
    ['e2e-tests.yaml', 'e2e'],
    ['e2e-tests.yaml', 'migration-e2e'],
    ['rust-backend.yml', 'docker'],
  ]) {
    const job = readWorkflowJobBlock(workflowName, jobName);
    assert.match(job, /type=gha/u, `${workflowName}:${jobName}`);
    assert.match(job, runtimeAction, `${workflowName}:${jobName}`);
  }
});

test('BuildKit cache scopes have one protected default-branch writer', () => {
  const workflows = new Map(
    ['docker-setup-check.yaml', 'e2e-tests.yaml', 'rust-backend.yml'].map(
      (workflowName) => [workflowName, readWorkflow(workflowName)]
    )
  );
  const scopeOwners = new Map([
    ['docker-web-dev', 'docker-setup-check.yaml'],
    ['docker-web-prod', 'docker-setup-check.yaml'],
    ['docker-tanstack-web-prod', 'docker-setup-check.yaml'],
    ['docker-storage-unzip-proxy', 'docker-setup-check.yaml'],
    ['docker-backend', 'rust-backend.yml'],
    ['docker-chat-realtime', 'e2e-tests.yaml'],
    ['docker-hive-prod', 'e2e-tests.yaml'],
    ['docker-hive-realtime', 'e2e-tests.yaml'],
    ['docker-markitdown', 'e2e-tests.yaml'],
    ['docker-meet-realtime', 'e2e-tests.yaml'],
    ['docker-supermemory', 'e2e-tests.yaml'],
  ]);

  for (const [scope, expectedOwner] of scopeOwners) {
    const exportPattern = new RegExp(
      `(?:--cache-to |DOCKER_WEB_CACHE_[A-Z_]+_TO=)type=gha,scope=${scope},`,
      'gu'
    );
    const owners = [...workflows].flatMap(([workflowName, source]) =>
      [...source.matchAll(exportPattern)].map(() => workflowName)
    );

    assert.deepEqual(owners, [expectedOwner], `${scope} must have one writer`);
  }

  const dockerSetup = workflows.get('docker-setup-check.yaml');
  const rustBackend = workflows.get('rust-backend.yml');
  const e2e = workflows.get('e2e-tests.yaml');
  assert.equal(
    [...e2e.matchAll(/uses: docker\/setup-buildx-action@[0-9a-f]{40} # v4\b/gu)]
      .length,
    3,
    'the bundle producer and both Dockerized E2E job families must use a cache-export-capable builder'
  );
  assert.equal(
    [
      ...e2e.matchAll(
        /BUILDX_BUILDER=\$\{\{ steps\.buildx\.outputs\.name \}\}/gu
      ),
    ].length,
    3,
    'the bundle producer and both Dockerized E2E job families must select their Buildx builder for Compose'
  );
  assert.doesNotMatch(
    dockerSetup,
    /\[\[ "\$GITHUB_REF" == "refs\/heads\/main" \|\| "\$GITHUB_REF" == "refs\/heads\/production" \]\]/u
  );
  assert.doesNotMatch(
    rustBackend,
    /\[\[ "\$GITHUB_REF" == "refs\/heads\/main" \|\| "\$GITHUB_REF" == "refs\/heads\/production" \]\]/u
  );
  assert.match(
    dockerSetup,
    /scope=docker-web-dev,mode=min/u,
    'the validation-only dev image should not export intermediate layers'
  );
  assert.doesNotMatch(
    e2e,
    /Configure trusted migration BuildKit cache exports/u
  );
});

test('every uploaded artifact declares retention and missing-file behavior', () => {
  for (const workflowName of listWorkflowFiles()) {
    for (const step of readStepBlocks(readWorkflow(workflowName))) {
      if (!/uses: actions\/upload-artifact@/u.test(step)) {
        continue;
      }

      assert.match(step, /retention-days:/u, workflowName);
      assert.match(
        step,
        /if-no-files-found: (?:error|ignore|warn)/u,
        workflowName
      );
    }
  }
});

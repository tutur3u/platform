import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { admitWorkflowRelease } from './workflow-release-admission.mjs';

const REPO_ROOT = join(import.meta.dirname, '..', '..');
const SOURCE = 'a'.repeat(40);
const MAIN_HEAD = 'b'.repeat(40);
const PRIOR_MAIN = 'c'.repeat(40);

function parseYaml(relPath) {
  const fullPath = join(REPO_ROOT, relPath);
  return JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml'; require 'json'; puts JSON.generate(YAML.safe_load(File.read(ARGV.fetch(0)), aliases: true))",
        fullPath,
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: 'pipe' }
    )
  );
}

function makeFakeGh({
  mainHead = MAIN_HEAD,
  ancestorOk = true,
  priorOk = true,
  failingWorkflow = null,
} = {}) {
  const runsByWorkflow = {
    'security-checks.yaml': {
      id: 101,
      run_number: 1,
      run_attempt: 1,
      head_sha: SOURCE,
      head_branch: 'main',
      event: 'push',
      status: 'completed',
      conclusion:
        failingWorkflow === 'security-checks.yaml' ? 'failure' : 'success',
      repository: { full_name: 'tutur3u/platform' },
      head_repository: { full_name: 'tutur3u/platform' },
    },
    'type-check.yaml': {
      id: 102,
      run_number: 1,
      run_attempt: 1,
      head_sha: SOURCE,
      head_branch: 'main',
      event: 'push',
      status: 'completed',
      conclusion: failingWorkflow === 'type-check.yaml' ? 'failure' : 'success',
      repository: { full_name: 'tutur3u/platform' },
      head_repository: { full_name: 'tutur3u/platform' },
    },
    'turbo-unit-tests.yaml': {
      id: 103,
      run_number: 1,
      run_attempt: 1,
      head_sha: SOURCE,
      head_branch: 'main',
      event: 'push',
      status: 'completed',
      conclusion:
        failingWorkflow === 'turbo-unit-tests.yaml' ? 'failure' : 'success',
      repository: { full_name: 'tutur3u/platform' },
      head_repository: { full_name: 'tutur3u/platform' },
    },
    'oxc-check.yaml': {
      id: 104,
      run_number: 1,
      run_attempt: 1,
      head_sha: SOURCE,
      head_branch: 'main',
      event: 'push',
      status: 'completed',
      conclusion: failingWorkflow === 'oxc-check.yaml' ? 'failure' : 'success',
      repository: { full_name: 'tutur3u/platform' },
      head_repository: { full_name: 'tutur3u/platform' },
    },
  };
  const jobsByRun = {
    102: [
      {
        name: 'Type Check',
        status: 'completed',
        conclusion: 'success',
        steps: [{ name: 'Run type check', conclusion: 'success' }],
      },
    ],
    103: [
      {
        name: 'Root script tests (24)',
        status: 'completed',
        conclusion: 'success',
        steps: [
          { name: 'Run complete root script suite', conclusion: 'success' },
        ],
      },
      ...[0, 1, 2, 3].map((n) => ({
        name: `Unit test shard (${n})`,
        status: 'completed',
        conclusion: 'success',
      })),
      {
        name: 'Run tests and collect coverage',
        status: 'completed',
        conclusion: 'success',
      },
    ],
    104: [
      { name: 'Oxlint Lint Check', status: 'completed', conclusion: 'success' },
      {
        name: 'Oxfmt Format Check',
        status: 'completed',
        conclusion: 'success',
      },
    ],
  };

  return (args) => {
    const endpoint = args[1] ?? '';
    if (endpoint === 'repos/tutur3u/platform/git/ref/heads/main') {
      return { ref: 'refs/heads/main', object: { sha: mainHead } };
    }
    if (endpoint.startsWith('repos/tutur3u/platform/compare/')) {
      const pair = endpoint
        .slice('repos/tutur3u/platform/compare/'.length)
        .split('?')[0];
      const [base, head] = pair.split('...');
      const ok = base === PRIOR_MAIN ? priorOk : ancestorOk;
      if (!ok) {
        return {
          status: 'diverged',
          ahead_by: 1,
          behind_by: 1,
          total_commits: 2,
          base_commit: { sha: base },
          merge_base_commit: { sha: '0'.repeat(40) },
          commits: [],
        };
      }
      return {
        status: base === head ? 'identical' : 'ahead',
        ahead_by: base === head ? 0 : 1,
        behind_by: 0,
        total_commits: base === head ? 0 : 1,
        base_commit: { sha: base },
        merge_base_commit: { sha: base },
        commits: [],
      };
    }
    for (const [wf, run] of Object.entries(runsByWorkflow)) {
      if (
        endpoint.startsWith(
          `repos/tutur3u/platform/actions/workflows/${wf}/runs?`
        )
      ) {
        return {
          workflow_runs: endpoint.includes(`head_sha=${SOURCE}`) ? [run] : [],
        };
      }
    }
    const jobMatch =
      /^repos\/tutur3u\/platform\/actions\/runs\/(\d+)\/attempts\/\d+\/jobs/.exec(
        endpoint
      );
    if (jobMatch) {
      return { jobs: jobsByRun[Number(jobMatch[1])] ?? [] };
    }
    throw new Error(`Unexpected gh endpoint: ${endpoint}`);
  };
}

function makeFakeGit(
  head = SOURCE,
  manifests = { 'apps/colab': '{"name":"@tuturuuu/colab"}' }
) {
  return (args) => {
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return `${head}\n`;
    if (args[0] === 'ls-tree') return `${Object.keys(manifests).join('\n')}\n`;
    if (args[0] === 'show') {
      const dir = args[1].split(':')[1].replace(/\/package\.json$/, '');
      if (dir in manifests) return manifests[dir];
      throw new Error('not found');
    }
    throw new Error(`Unexpected git call: ${args.join(' ')}`);
  };
}

const baseDispatchEnv = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: SOURCE,
  SOURCE_SHA: SOURCE,
};

test('admitWorkflowRelease admits exact main dispatch with green release CI', () => {
  const res = admitWorkflowRelease({
    appDir: 'apps/colab',
    env: baseDispatchEnv,
    requireExplicitSource: true,
    gh: makeFakeGh(),
    git: makeFakeGit(),
  });
  assert.equal(res.source, SOURCE);
  assert.equal(res.mainHead, MAIN_HEAD);
  assert.equal(res.evidence['security-checks.yaml'].id, 101);
  assert.equal(res.evidence['type-check.yaml'].id, 102);
  assert.equal(res.evidence['turbo-unit-tests.yaml'].id, 103);
  assert.equal(res.evidence['oxc-check.yaml'].id, 104);
});

test('admitWorkflowRelease admits apps/discord (no package.json) when all exact-SHA CI passes, and fails closed when any check is missing', () => {
  const ok = admitWorkflowRelease({
    appDir: 'apps/discord',
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_EVENT_NAME: 'workflow_run',
      GITHUB_REF: 'refs/heads/main',
      SOURCE_SHA: SOURCE,
    },
    allowWorkflowRun: true,
    gh: makeFakeGh(),
    git: makeFakeGit(SOURCE, {}),
  });
  assert.equal(ok.source, SOURCE);

  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/discord',
        env: {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_EVENT_NAME: 'workflow_run',
          GITHUB_REF: 'refs/heads/main',
          SOURCE_SHA: SOURCE,
        },
        allowWorkflowRun: true,
        gh: makeFakeGh({ failingWorkflow: 'oxc-check.yaml' }),
        git: makeFakeGit(SOURCE, {}),
      }),
    /RELEASE_CI_APP_MANIFEST/u
  );
});

test('mutants: refuses non-main ref, non-ancestor SHA, mismatched checkout, un-CId SHA, rewritten main, and disallowed triggers', () => {
  // 1. Non-main ref (production branch)
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/colab',
        env: { ...baseDispatchEnv, GITHUB_REF: 'refs/heads/production' },
        gh: makeFakeGh(),
        git: makeFakeGit(),
      }),
    /Release dispatch requires refs\/heads\/main/u
  );

  // 2. Push trigger refused even on refs/heads/main
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/colab',
        env: { ...baseDispatchEnv, GITHUB_EVENT_NAME: 'push' },
        gh: makeFakeGh(),
        git: makeFakeGit(),
      }),
    /Disallowed release trigger: push/u
  );

  // 3. workflow_run refused without allowWorkflowRun
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/mobile',
        env: { ...baseDispatchEnv, GITHUB_EVENT_NAME: 'workflow_run' },
        gh: makeFakeGh(),
        git: makeFakeGit(),
      }),
    /Disallowed release trigger: workflow_run/u
  );

  // 4. Explicit source required (empty SOURCE_SHA refused for colab)
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/colab',
        env: { ...baseDispatchEnv, SOURCE_SHA: '' },
        requireExplicitSource: true,
        gh: makeFakeGh(),
        git: makeFakeGit(),
      }),
    /AssertionError/u
  );

  // 5. Commit not reachable from refs/heads/main
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/playground-execution',
        env: baseDispatchEnv,
        gh: makeFakeGh({ ancestorOk: false }),
        git: makeFakeGit(),
      }),
    /not reachable from refs\/heads\/main/u
  );

  // 6. Checkout HEAD differs from admitted source
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/mobile',
        env: baseDispatchEnv,
        gh: makeFakeGh(),
        git: makeFakeGit('d'.repeat(40)),
      }),
    /Checkout differs/u
  );

  // 7. Un-CI'd SHA (failed Security Checks)
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/playground-execution',
        env: baseDispatchEnv,
        gh: makeFakeGh({ failingWorkflow: 'security-checks.yaml' }),
        git: makeFakeGit(),
      }),
    /Security Checks must pass/u
  );

  // 8. Rewritten main between admission job and deploy job
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/colab',
        env: { ...baseDispatchEnv, OBSERVED_MAIN_HEAD: PRIOR_MAIN },
        gh: makeFakeGh({ priorOk: false }),
        git: makeFakeGit(),
      }),
    /Main was rewritten/u
  );

  // 9. workflow_run on non-main ref refused even with allowWorkflowRun
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/discord',
        env: {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_EVENT_NAME: 'workflow_run',
          GITHUB_REF: 'refs/heads/production',
          SOURCE_SHA: SOURCE,
        },
        allowWorkflowRun: true,
        gh: makeFakeGh(),
        git: makeFakeGit(),
      }),
    /Workflow-run release requires refs\/heads\/main/u
  );
});

test('admitWorkflowRelease pinOnly enforces main pin while skipping release CI for emergency stop fences', () => {
  const ok = admitWorkflowRelease({
    appDir: 'apps/playground-execution',
    env: baseDispatchEnv,
    pinOnly: true,
    gh: makeFakeGh({ failingWorkflow: 'security-checks.yaml' }),
    git: makeFakeGit(),
  });
  assert.equal(ok.source, SOURCE);
  assert.equal(ok.mainHead, MAIN_HEAD);
  assert.equal(ok.evidence, null);

  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/playground-execution',
        env: { ...baseDispatchEnv, GITHUB_REF: 'refs/heads/production' },
        pinOnly: true,
        gh: makeFakeGh({ failingWorkflow: 'security-checks.yaml' }),
        git: makeFakeGit(),
      }),
    /Release dispatch requires refs\/heads\/main/u
  );
});

test('sourceOnMain admits an approved commit after main moved on and refuses one outside main', () => {
  const admit = (options = {}, env = {}) =>
    admitWorkflowRelease({
      appDir: 'apps/mobile-react-native',
      // The run was dispatched from a newer main head than the source.
      env: { ...baseDispatchEnv, GITHUB_SHA: MAIN_HEAD, ...env },
      requireExplicitSource: true,
      sourceOnMain: true,
      gh: makeFakeGh(),
      git: makeFakeGit(),
      ...options,
    });
  const admitted = admit();
  assert.equal(admitted.source, SOURCE);
  assert.equal(admitted.mainHead, MAIN_HEAD);

  assert.throws(
    () => admit({ gh: makeFakeGh({ ancestorOk: false }) }),
    /not reachable from refs\/heads\/main/u
  );
  assert.throws(
    () =>
      admit({ gh: makeFakeGh({ failingWorkflow: 'security-checks.yaml' }) }),
    /Security Checks must pass/u
  );
  // The checkout must be the approved commit, not the dispatched head.
  assert.throws(() => admit({ head: MAIN_HEAD }), /Checkout differs/u);
  assert.throws(
    () => admit({}, { SOURCE_SHA: undefined }),
    assert.AssertionError
  );
  assert.throws(
    () => admit({}, { GITHUB_REF: 'refs/heads/production' }),
    /refs\/heads\/main/u
  );
  assert.throws(
    () => admit({ requireExplicitSource: false }),
    /must be explicit/u
  );
  // Every other caller keeps the exact match with the dispatched commit.
  assert.throws(
    () => admit({ sourceOnMain: false }),
    /Source differs from the main dispatch/u
  );
});

test('releaseTag admits only a dispatch from the release tag of its scope', () => {
  const ref = `refs/tags/release/learn-judge/${SOURCE.slice(0, 12)}`;
  const admit = (env, options) => {
    const gh = makeFakeGh(options);
    return admitWorkflowRelease({
      appDir: 'apps/colab',
      releaseTag: 'learn-judge',
      env: { ...baseDispatchEnv, GITHUB_REF: ref, ...env },
      gh: (args) =>
        args[1] === `repos/tutur3u/platform/git/${ref.replace('refs/', 'ref/')}`
          ? {
              ref,
              object: { type: 'commit', sha: options?.tagged ?? SOURCE },
            }
          : gh(args),
      git: makeFakeGit(),
    });
  };
  // The main head is a later commit; the tag names the approved one.
  const admitted = admit();
  assert.equal(admitted.source, SOURCE);
  assert.equal(admitted.mainHead, MAIN_HEAD);

  for (const other of [
    'refs/heads/main',
    ref.replace('learn-judge', 'web'),
    ref.replace('release', 'Release'),
    `${ref}0`,
  ])
    assert.throws(
      () => admit({ GITHUB_REF: other }),
      /Release requires a dispatch from refs\/tags\/release\/learn-judge/u,
      other
    );
  assert.throws(
    () => admit({ GITHUB_EVENT_NAME: 'push' }),
    /Release requires a dispatch/u
  );
  assert.throws(
    () => admit({}, { tagged: 'd'.repeat(40) }),
    /Release tag commit differs from source/u
  );
  assert.throws(() => admit({}, { ancestorOk: false }));
  assert.throws(
    () => admit({}, { failingWorkflow: 'security-checks.yaml' }),
    /security/iu
  );
});

test('all 6 hardened workflows require main-pin + release CI admission before any provider write', () => {
  const cases = [
    {
      file: '.github/workflows/colab-cloudflare.yaml',
      appDir: 'apps/colab',
      admissionJob: 'release-admission',
      providerJobs: [
        {
          job: 'deploy',
          writePattern: new RegExp(['wran', 'gler deploy'].join(''), 'u'),
        },
      ],
    },
    {
      file: '.github/workflows/playground-execution-production.yaml',
      appDir: 'apps/playground-execution',
      admissionJob: 'release-admission',
      providerJobs: [{ job: 'deploy', writePattern: /cf deploy --prebuilt/u }],
    },
    {
      file: '.github/workflows/learn-judge-production.yaml',
      appDir: 'apps/playground-execution',
      admissionJob: 'release-admission',
      providerJobs: [{ job: 'deploy', writePattern: /cf deploy --prebuilt/u }],
    },
    {
      file: '.github/workflows/playground-execution-control.yaml',
      appDir: 'apps/playground-execution',
      admissionJob: 'release-admission',
      providerJobs: [{ job: 'control', writePattern: /\$origin\/control/u }],
    },
    {
      file: '.github/workflows/discord-modal-deploy.yml',
      appDir: 'apps/discord',
      admissionJob: 'trigger',
      providerJobs: [{ job: 'deploy', writePattern: /modal deploy/u }],
    },
    {
      file: '.github/workflows/mobile-deploy-stores.yaml',
      appDir: 'apps/mobile',
      admissionJob: 'release-admission',
      providerJobs: [
        {
          job: 'mobile-credentials-preflight',
          writePattern: /mobile-deployment\/bundle/u,
        },
        { job: 'publish-android-internal', writePattern: /play-beta\.mjs/u },
        { job: 'publish-ios-testflight', writePattern: /verify-store\.mjs/u },
        {
          job: 'publish-macos-app-store',
          writePattern: /with-apple-bundle\.mjs macos-preflight/u,
        },
        {
          job: 'prepare-macos-store-listing',
          writePattern: /with-apple-bundle\.mjs macos-listing/u,
        },
        {
          job: 'retry-ios-testflight-review',
          writePattern: /mobile-review-bundle\.json/u,
        },
      ],
    },
  ];

  for (const spec of cases) {
    const parsed = parseYaml(spec.file);
    const raw = readFileSync(join(REPO_ROOT, spec.file), 'utf8');
    assert.ok(
      raw.includes('workflow-release-admission.mjs'),
      `${spec.file} calls helper`
    );

    const admitJob = parsed.jobs[spec.admissionJob];
    assert.ok(admitJob, `${spec.file} defines ${spec.admissionJob}`);
    assert.equal(
      admitJob.environment,
      undefined,
      `${spec.file}:${spec.admissionJob} must be environmentless`
    );
    assert.equal(
      admitJob.permissions?.actions,
      'read',
      `${spec.file}:${spec.admissionJob} needs actions: read`
    );
    const admitStep = admitJob.steps.find(
      (s) =>
        typeof s.run === 'string' &&
        s.run.includes(`workflow-release-admission.mjs ${spec.appDir}`)
    );
    assert.ok(
      admitStep,
      `${spec.file}:${spec.admissionJob} runs workflow-release-admission.mjs ${spec.appDir}`
    );
    if (spec.file === '.github/workflows/playground-execution-control.yaml') {
      assert.match(
        admitStep.run,
        /if \[ "\$ENABLED" = true \]; then[\s\S]*workflow-release-admission\.mjs apps\/playground-execution\n[\s\S]*else[\s\S]*workflow-release-admission\.mjs apps\/playground-execution --pin-only/u,
        'playground-execution-control.yaml must require release CI when enabled=true and --pin-only for emergency pause (enabled=false)'
      );
    } else {
      assert.doesNotMatch(
        admitStep.run,
        /--pin-only/u,
        `${spec.file}:${spec.admissionJob} must enforce full release CI`
      );
    }

    for (const pj of spec.providerJobs) {
      const job = parsed.jobs[pj.job];
      assert.ok(job, `${spec.file} defines ${pj.job}`);
      const needs = Array.isArray(job.needs) ? job.needs : [job.needs];
      assert.ok(
        needs.includes(spec.admissionJob),
        `${spec.file}:${pj.job} must need ${spec.admissionJob}`
      );
      const admitIdx = job.steps.findIndex(
        (s) =>
          typeof s.run === 'string' &&
          s.run.includes(`workflow-release-admission.mjs ${spec.appDir}`)
      );
      const writeIdx = job.steps.findIndex(
        (s) => typeof s.run === 'string' && pj.writePattern.test(s.run)
      );
      assert.ok(
        admitIdx >= 0,
        `${spec.file}:${pj.job} re-checks admission before writes`
      );
      assert.ok(
        writeIdx > admitIdx,
        `${spec.file}:${pj.job} admits (${admitIdx}) BEFORE provider write (${writeIdx})`
      );
    }
  }
});

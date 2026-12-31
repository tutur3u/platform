// A main Test run that reused the queue's result ran no tests itself. Every
// release gate accepts it only while the queue run still proves the tests.
import assert from 'node:assert/strict';
import test from 'node:test';
import { greenSource } from '../desktop-canary/ci-green.mjs';
import { waitForChecks } from '../lumen-release/main-checks.mjs';
import { qualifyBeta } from './beta-release.mjs';
import { requireAppReleaseCi } from './independent-release-ci.mjs';
import { checkExactShaGates } from './main-follow-enqueue.mjs';
import { createTaggerClient } from './main-follow-tagger-client.mjs';
import { admitRelease } from './meet-standalone-release.mjs';
import { green } from './npm-hourly.mjs';
import { waitReleaseMain } from './wait-release-main.mjs';
import {
  MAIN_RUN,
  QUEUE_RUN,
  queueFixture,
  REUSE_REFUSED,
  reusedFixture,
  testAnswers,
} from './queue-test-proof-fixture.mjs';

const SOURCE = 'a'.repeat(40);
const PREFIX = 'repos/tutur3u/platform/';
const ok = { status: 'completed', conclusion: 'success' };
const job = (name, ...steps) => ({
  name,
  ...ok,
  steps: steps.map((step) => ({ name: step, ...ok })),
});
const OTHER_JOBS = {
  'security-checks.yaml': [job('Secret scan', 'Scan for secrets')],
  'type-check.yaml': [job('Type Check', 'Run type check')],
  'oxc-check.yaml': [
    job('Oxfmt Format Check', 'Check Oxc formatting'),
    job('Oxlint Lint Check', 'Check Oxc linting'),
  ],
  'main-fast-checks.yaml': [
    job('Main Fast Checks', 'Require successful selected checks'),
  ],
  'cron-control-cloudflare.yaml': [job('validate')],
  'required-account-mfa-contract.yaml': [job('contract')],
};

/** Reads main at SOURCE with every other release check green. */
function reader(change) {
  const queue = queueFixture(SOURCE);
  const main = reusedFixture(SOURCE);
  change(queue, main);
  const answers = testAnswers(queue, main, SOURCE);
  const runs = Object.keys(OTHER_JOBS).map((file, index) => ({
    ...main.run,
    ...ok,
    run_attempt: 1,
    id: index + 1,
    run_number: index + 1,
    workflow_id: index + 1,
    path: `.github/workflows/${file}`,
  }));
  runs.push(main.run);
  const jobs = Object.values(OTHER_JOBS).map((list, index) =>
    list.map((entry) => ({
      ...entry,
      run_id: index + 1,
      run_attempt: 1,
      head_sha: SOURCE,
    }))
  );
  return (path) => {
    if (Object.hasOwn(answers, path)) return structuredClone(answers[path]);
    const file = /^actions\/workflows\/([^/]+)\/runs\?/u.exec(path)?.[1];
    const listed = file
      ? runs.filter((run) => run.path.endsWith(`/${file}`))
      : path.startsWith('actions/runs?') && runs;
    if (listed) return { total_count: listed.length, workflow_runs: listed };
    const id = Number(
      /^actions\/runs\/(\d+)\/(?:attempts\/\d+\/)?jobs\?/u.exec(path)?.[1]
    );
    const list = id === MAIN_RUN ? main.jobs : jobs[id - 1];
    if (list) return { total_count: list.length, jobs: list };
    if (path === 'git/ref/heads/main')
      return {
        ref: 'refs/heads/main',
        object: { type: 'commit', sha: SOURCE },
      };
    throw new Error(`Unexpected read ${path}`);
  };
}

const cli =
  (read) =>
  ([method, path]) => {
    assert.equal(method, 'api');
    return read(path.replace(PREFIX, ''));
  };
const http = (read) => async (url) => {
  const body = JSON.stringify(
    read(url.replace(`https://api.github.com/${PREFIX}`, ''))
  );
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => JSON.parse(body),
    text: async () => body,
  };
};

// Meet reads the exact commit first, then an earlier one with the same inputs.
async function meet(read, release) {
  const answers = http((path) => {
    const file = /workflows\/([^/]+)\//u.exec(path)?.[1];
    const other = file === 'meet-cloudflare.yaml';
    if (!path.includes(`head_sha=${release}`)) return read(path);
    if (release === SOURCE && !other) return read(path);
    const [run] = read(
      `actions/workflows/security-checks.yaml/runs?`
    ).workflow_runs;
    const conclusion = file === 'turbo-unit-tests.yaml' ? 'failure' : 'success';
    return {
      total_count: 1,
      workflow_runs: [
        {
          ...run,
          path: `.github/workflows/${file}`,
          head_sha: release,
          conclusion,
        },
      ],
    };
  });
  const git = {
    'rev-parse': () => release,
    'ls-tree': () => 'apps/meet',
    show: () => '{"name":"@tuturuuu/meet"}',
    'rev-list': () => '1',
    diff: () => 'apps/other/page.tsx\0',
  };
  const live = {
    appName: 'meet',
    environment: 'production',
    refName: 'production',
    commitHash: 'e'.repeat(40),
  };
  const { checks } = await admitRelease({
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_REF: 'refs/heads/production',
      GITHUB_SHA: release,
      SOURCE_SHA: release,
      GITHUB_RUN_ID: '4',
      GH_TOKEN: 'token',
    },
    run: (_, [command]) => git[command]?.() ?? '',
    fetcher: async (url) =>
      new URL(url).host === 'api.github.com'
        ? answers(url)
        : { ok: true, text: async () => JSON.stringify(live) },
    receipt: () => {},
    exceptions: [],
  });
  const { equivalentSha = release } = checks['turbo-unit-tests.yaml'];
  return equivalentSha === SOURCE;
}

// Production is promoted when every run of main's commit is green.
async function promotion(read) {
  const commit = await waitReleaseMain({
    repository: 'tutur3u/platform',
    currentRun: '1',
    log() {},
    sleep: async () => {},
    run: (command, args) => {
      if (command === 'git') return SOURCE;
      const path = args
        .find((arg) => arg.startsWith('repos/'))
        .replace(PREFIX, '');
      if (path === 'actions/workflows') return '';
      const body = read(path);
      return JSON.stringify(
        args.includes('--jq')
          ? {
              total: body.total_count,
              runs: body.workflow_runs.map((run) => ({
                databaseId: String(run.id),
                workflowDatabaseId: String(run.workflow_id),
                status: run.status,
                conclusion: run.conclusion,
                headSha: run.head_sha,
              })),
            }
          : body
      );
    },
  });
  return commit === SOURCE;
}

async function lumen(read) {
  await waitForChecks(
    SOURCE,
    async (path) => JSON.stringify(read(`actions/${path}`)),
    { tries: 1, say() {} }
  );
  return true;
}

const gates = {
  'app release': (read) =>
    requireAppReleaseCi({
      appDir: 'apps/web',
      source: SOURCE,
      gh: cli(read),
      git: () => {
        throw new Error('The exact commit has no evidence');
      },
    })['turbo-unit-tests.yaml'].id === QUEUE_RUN,
  'main-follow driver': (read) =>
    checkExactShaGates({ sha: SOURCE, gh: cli(read) }).green,
  'main-follow tagger': async (read) => {
    const client = createTaggerClient({
      deployKey: 'key',
      githubToken: 'token',
      fetch: http(read),
    });
    return (await client.verifyGreenSha({ sha: SOURCE })).ok;
  },
  'npm release': (read) => green(SOURCE, read),
  'desktop beta': (read) =>
    Boolean(
      qualifyBeta({
        env: {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_REF: 'refs/heads/main',
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          GITHUB_SHA: SOURCE,
          EXPECTED_SHA: SOURCE,
        },
        head: SOURCE,
        gh: cli(read),
      }).digest
    ),
  'desktop canary': async (read) =>
    (await greenSource(async (path) => read(path), SOURCE, true)) === SOURCE,
  'meet at the exact commit': (read) => meet(read, SOURCE),
  'meet at an earlier commit': (read) => meet(read, 'd'.repeat(40)),
  lumen,
  'production promotion': promotion,
};

for (const [name, gate] of Object.entries(gates)) {
  test(`${name}: accepts a reused result that the queue run proves`, async () => {
    assert.equal(await gate(reader(() => {})), true);
  });
  for (const [state, change] of Object.entries(REUSE_REFUSED)) {
    test(`${name}: refuses a reused result with ${state}`, async () => {
      let accepted = false;
      try {
        accepted = await gate(reader(change));
      } catch (error) {
        assert.doesNotMatch(error.message, /Unexpected read|not a function/u);
      }
      assert.equal(accepted, false);
    });
  }
}

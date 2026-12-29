import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealBuildOutput } from './cf-build-output-tree.mjs';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { API, github, marker, run } from './meet-release-gates-fixture.mjs';
import { productionMigrationMarker } from './meet-release-gates.mjs';

// The workflow starts this file as its own process. Importing its functions
// cannot show a module loop, so every case here runs the real command. Only the
// answers of gh, git, bun, GitHub and Cloudflare are invented.
const script = fileURLToPath(
  new URL('./control-worker-release.mjs', import.meta.url)
);
const app = 'deploy-coordinator';
const root = `apps/${app}`;
const live = '1'.repeat(40);
const source = '2'.repeat(40);
const dispatch = '3'.repeat(40);
const tree = '6'.repeat(40);
const uuid = (digit) =>
  [8, 4, 4, 4, 12].map((n) => String(digit).repeat(n)).join('-');
const previous = { deployment: uuid(1), version: uuid(2), source: live };
const released = { deployment: uuid(3), version: uuid(4), source };
const runId = '42';
const gates = {
  'security-checks.yaml': { 'Secret scan': 'Scan for secrets' },
  'type-check.yaml': { 'Type Check': 'Run type check' },
  'oxc-check.yaml': {
    'Oxfmt Format Check': 'Check Oxc formatting',
    'Oxlint Lint Check': 'Check Oxc linting',
  },
  'turbo-unit-tests.yaml': {
    'Root script tests (24)': 'Require all root script shards from one plan',
    'Unit Tests (24)': 'Require every unit-test shard',
  },
};
const passed = { status: 'completed', conclusion: 'success' };

async function githubAnswers() {
  const answers = {};
  const { readJson } = github({ markers: [marker(live)] });
  await productionMigrationMarker(async (url) => {
    answers[url] = await readJson(url);
    return answers[url];
  });
  const add = (path, value) => {
    answers[`${API}/${path}`] = value;
  };
  for (const ref of [source, live]) {
    const path = 'apps/database/supabase/migrations';
    add(`contents/apps/database/supabase?ref=${ref}`, [
      {
        name: 'migrations',
        type: 'dir',
        path,
        sha: tree,
        url: `${API}/contents/${path}?ref=${ref}`,
        git_url: `${API}/git/trees/${tree}`,
      },
    ]);
  }
  const commit = (sha, parent) => ({
    sha,
    parents: [{ sha: parent }],
    commit: {
      committer: { date: new Date(Date.now() - 60_000).toISOString() },
    },
  });
  add('git/ref/heads/main', {
    ref: 'refs/heads/main',
    object: { type: 'commit', sha: dispatch },
  });
  add(`commits?sha=${dispatch}&per_page=100`, [
    commit(dispatch, source),
    commit(source, live),
  ]);
  for (const [index, [file, checks]] of Object.entries(gates).entries()) {
    const id = 100 + index;
    add(
      `actions/workflows/${file}/runs?event=push&branch=main&head_sha=${source}&per_page=100`,
      {
        total_count: 1,
        workflow_runs: [run(source, { id, path: `.github/workflows/${file}` })],
      }
    );
    const jobs = Object.entries(checks).map(([name, step]) => ({
      name,
      run_id: id,
      head_sha: source,
      run_attempt: 1,
      ...passed,
      steps: [{ name: step, ...passed }],
    }));
    if (file === 'type-check.yaml')
      jobs.push({ ...jobs[0], conclusion: 'skipped', steps: [] });
    add(`actions/runs/${id}/attempts/1/jobs?per_page=100`, {
      total_count: jobs.length,
      jobs,
    });
  }
  add(`compare/${live}...${source}?per_page=1`, {
    status: 'ahead',
    base_commit: { sha: live },
    merge_base_commit: { sha: live },
    ahead_by: 1,
    behind_by: 0,
  });
  add(`actions/runs/${runId}/attempts/1/jobs?per_page=100`, {
    total_count: 1,
    jobs: [
      {
        name: 'deploy',
        run_id: Number(runId),
        run_attempt: 1,
        head_sha: dispatch,
        status: 'in_progress',
        conclusion: null,
      },
    ],
  });
  return answers;
}

const tool = `
const { readFileSync } = require('node:fs');
const [name, ...args] = process.argv.slice(2);
const call = args.join(' ');
if (name === 'git' && call === 'rev-parse HEAD') console.log(process.env.REQUESTED_SHA);
else if (name === 'bun' && call === '--version') console.log('1.5.0');
else if (name === 'gh' && args[0] === 'api') {
  const answer = JSON.parse(readFileSync(process.env.FAKE_GITHUB, 'utf8'))[args[1]];
  if (answer === undefined) throw new Error('Unexpected read ' + args[1]);
  console.log(JSON.stringify(answer));
} else throw new Error('Unexpected command ' + name + ' ' + call);
`;

const network = `
const { readFileSync } = require('node:fs');
globalThis.fetch = async (url) => {
  const answers = JSON.parse(readFileSync(process.env.FAKE_FETCH, 'utf8'));
  if (answers.hang) return new Promise(() => {});
  if (!(url in answers)) throw new Error('Unexpected request ' + url);
  return Response.json(answers[url]);
};
`;

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'control-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (path, value) => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(
      full,
      typeof value === 'string' ? value : JSON.stringify(value)
    );
    return full;
  };
  file('package.json', { packageManager: 'bun@1.5.0' });
  file(`${root}/package.json`, {
    packageManager: 'bun@1.5.0',
    devDependencies: { cf: '1.4.0' },
  });
  file(`${root}/node_modules/cf/package.json`, { version: '1.4.0' });
  file(`${root}/.cloudflare/output/v1/worker.js`, 'export default {};');
  sealBuildOutput(join(dir, root), source);
  const seal = readFileSync(
    join(dir, root, '.cloudflare/output/tuturuuu-build-output-seal.json')
  );
  const settings = (name, value) =>
    file(`temp/${app}-settings-${name}.json`, value);
  settings('before', {
    rollback: [
      {
        id: previous.deployment,
        versions: [{ version_id: previous.version, percentage: 100 }],
      },
    ],
  });
  const fake = file('fake-tool.cjs', tool);
  for (const name of ['gh', 'git', 'bun'])
    chmodSync(
      file(
        `bin/${name}`,
        `#!/bin/sh\nexec "${process.execPath}" "${fake}" ${name} "$@"\n`
      ),
      0o755
    );
  const answers = await githubAnswers();
  const provider = (target, extra) => {
    const base = `https://api.cloudflare.com/client/v4/accounts/e8912e2867beecc673d171907bf09649/workers/scripts/tuturuuu-${app}`;
    const compare = `${API}/compare/${source}...${target.source}?per_page=1&page=2`;
    return file('fetch.json', {
      [`${base}/deployments`]: {
        success: true,
        result: {
          deployments: [
            {
              id: target.deployment,
              versions: [{ version_id: target.version, percentage: 100 }],
            },
          ],
        },
      },
      [`${base}/versions/${target.version}`]: {
        success: true,
        result: {
          id: target.version,
          annotations: { 'workers/message': target.source },
        },
      },
      [compare]: comparisonFor(compare, 'behind'),
      ...extra,
    });
  };
  const start = (mode) =>
    spawnSync(
      process.execPath,
      ['--require', file('network.cjs', network), script, mode, app],
      {
        cwd: dir,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          PATH: [join(dir, 'bin'), process.env.PATH].join(delimiter),
          FAKE_GITHUB: file('github.json', answers),
          FAKE_FETCH: join(dir, 'fetch.json'),
          RUNNER_TEMP: join(dir, 'temp'),
          GH_TOKEN: 'fixture-token',
          CLOUDFLARE_API_TOKEN: 'fixture-token',
          CLOUDFLARE_ACCOUNT_ID: 'e8912e2867beecc673d171907bf09649',
          INDEPENDENT_RELEASE: 'true',
          REQUESTED_SHA: source,
          RELEASED_SHA: source,
          SEAL_DIGEST: createHash('sha256').update(seal).digest('hex'),
          PREVIOUS_DEPLOYMENT_ID: previous.deployment,
          PREVIOUS_VERSION_ID: previous.version,
          GITHUB_SHA: dispatch,
          GITHUB_REF: 'refs/heads/main',
          GITHUB_JOB: 'deploy',
          GITHUB_RUN_ID: runId,
          GITHUB_RUN_ATTEMPT: '1',
        },
      }
    );
  const receipt = (name) =>
    JSON.parse(readFileSync(join(dir, 'temp', name), 'utf8'));
  return { answers, provider, receipt, settings, start };
}

function finished(result, status) {
  assert.equal(result.error, undefined);
  assert.equal(result.status, status, result.stderr);
}

test('the release command completes its checks before and after publication', async (t) => {
  const { provider, receipt, settings, start } = await fixture(t);
  provider(previous);
  finished(start('before'), 0);
  const pin = receipt('coordinator-pin.json');
  assert.equal(pin.source, source);
  assert.equal(pin.liveBefore, live);
  assert.equal(pin.claimId, `dc-${runId}-1`);

  settings('receipt', { version: released.version });
  settings('claim', {
    deployment: released.deployment,
    version: released.version,
  });
  provider(released);
  finished(start('verify'), 0);
  const confirmed = receipt('coordinator-confirmed.json');
  assert.equal(confirmed.liveAfter, source);
  assert.equal(confirmed.version, released.version);
  assert.equal(confirmed.deployment, released.deployment);

  // The same live version under another claim is not this release.
  settings('claim', {
    deployment: previous.deployment,
    version: released.version,
  });
  const refused = start('verify');
  finished(refused, 1);
  assert.match(
    refused.stderr,
    /^Control Worker release stopped in verify: PIN_RECEIPT$/mu
  );
});

test('the release command refuses a deploy job that is no longer running', async (t) => {
  const { answers, provider, receipt, start } = await fixture(t);
  provider(previous);
  Object.assign(
    answers[`${API}/actions/runs/${runId}/attempts/1/jobs?per_page=100`]
      .jobs[0],
    passed
  );
  const result = start('before');
  finished(result, 1);
  assert.match(
    result.stderr,
    /^Control Worker release stopped in before: PIN_CLAIM$/mu
  );
  assert.throws(() => receipt('coordinator-pin.json'), { code: 'ENOENT' });
});

test('a check that never settles cannot end as a success', async (t) => {
  const { provider, start } = await fixture(t);
  provider(previous, { hang: true });
  for (const mode of ['before', 'verify']) {
    const result = start(mode);
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
  }
});

test('each recovery command ends with its own refusal when evidence is missing', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'control-recovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const preload = join(dir, 'network.cjs');
  writeFileSync(preload, network);
  const commands = {
    'publication-recovery.mjs': [
      'prepare',
      'receipt',
      'claim',
      'verify',
      'restore',
    ],
    'manual-recovery.mjs': ['prepare', 'restore'],
  };
  for (const [name, modes] of Object.entries(commands)) {
    const recovery = fileURLToPath(
      new URL(`../../${root}/scripts/${name}`, import.meta.url)
    );
    for (const mode of modes) {
      const result = spawnSync(
        process.execPath,
        ['--require', preload, recovery, mode],
        {
          cwd: dir,
          encoding: 'utf8',
          input: '',
          timeout: 60_000,
          env: { PATH: '', RUNNER_TEMP: dir },
        }
      );
      finished(result, 1);
      assert.match(
        result.stderr,
        /unconfirmed\. Reconcile before any further/u
      );
    }
  }
});

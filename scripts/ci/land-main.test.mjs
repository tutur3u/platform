import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkReview,
  readLandingEvidence,
  verifyLanding,
  verifyLandingRange,
} from '../../packages/sdk/src/cli/git-guard-landing.mjs';
import { land, pushLanding, refuseQueueFiles } from './land-main.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const next = 'c'.repeat(40);
const rebuilt = 'd'.repeat(40);
const branch = 'land/' + base + '-' + head;
const repo = { id: 536896722, full_name: 'tutur3u/platform' };

test('names a queue file, the reason and the way before landing', () => {
  const calls = [];
  const git = (answer) => (args) => {
    calls.push(args);
    return answer;
  };
  const file = '.github/workflows/type-check.yaml';
  assert.throws(
    () => refuseQueueFiles({ base, head, git: git(`${file}\n\n${file}\n`) }),
    (error) =>
      error.message.startsWith(`${file} cannot land directly.`) &&
      /follow "Changing a queue workflow" in apps/u.test(error.message)
  );
  refuseQueueFiles({ base, head, git: git('') });
  assert(calls.every((args) => args.includes(`${base}..${head}`)));
  assert(calls.every((args) => args.includes(file)));
});

function evidence() {
  const pages = new Map();
  const ref = {
    ref: 'refs/heads/' + branch,
    object: { type: 'commit', sha: head },
  };
  pages.set('git/ref/heads/' + branch, ref);
  const api = (path) => {
    assert(pages.has(path), 'Unexpected API call ' + path);
    return pages.get(path);
  };
  const workflows = ['turbo-unit-tests.yaml', 'type-check.yaml'].map(
    (file, i) => {
      const name = 'Queue verdict: ' + ['Test', 'Types'][i];
      const complete = {
        head_sha: head,
        status: 'completed',
        conclusion: 'success',
        completed_at: '2026-12-29T04:10:00Z',
      };
      const run = {
        ...complete,
        id: 100 + i,
        check_suite_id: 200 + i,
        head_branch: branch,
        repository: repo,
        head_repository: repo,
        path: '.github/workflows/' + file,
        actor: { login: 'vhpx', type: 'User', id: 81307469 },
        run_attempt: 1,
        event: 'push',
        created_at: '2026-12-29T04:00:00Z',
        updated_at: '2026-12-29T04:11:00Z',
      };
      const check = {
        ...complete,
        name,
        id: 300 + i,
        app: { id: 15368 },
        check_suite: { id: run.check_suite_id },
      };
      const job = {
        ...complete,
        name,
        run_id: run.id,
        check_run_url:
          'https://api.github.com/repos/tutur3u/platform/check-runs/' +
          check.id,
      };
      const runs = { total_count: 1, workflow_runs: [run] };
      const jobs = { total_count: 1, jobs: [job] };
      const checks = { total_count: 1, check_runs: [check] };
      pages.set(
        'actions/workflows/' +
          file +
          '/runs?event=push&branch=' +
          encodeURIComponent(branch) +
          '&head_sha=' +
          head +
          '&per_page=100',
        runs
      );
      pages.set(
        'actions/runs/' + run.id + '/attempts/1/jobs?per_page=100',
        jobs
      );
      pages.set(
        'check-suites/' +
          run.check_suite_id +
          '/check-runs?filter=all&per_page=100&check_name=' +
          encodeURIComponent(name),
        checks
      );
      return { run, job, check, jobs, checks, runs };
    }
  );
  return { workflows, ref, verified: () => verifyLanding({ base, head, api }) };
}

test('matches both successful push runs and their exact verdict jobs and checks', () => {
  const fixture = evidence();
  assert.equal(fixture.verified(), true);
  fixture.ref.object.sha = next;
  assert.throws(fixture.verified, /branch/u);
});

for (const i of [0, 1]) {
  const label = ['Test', 'Types'][i];
  test(label + ' must run and finish before promotion', () => {
    const fixture = evidence();
    const { run, runs } = fixture.workflows[i];
    Object.assign(run, { status: 'queued', conclusion: null });
    assert.equal(fixture.verified(), false);
    Object.assign(runs, { total_count: 0, workflow_runs: [] });
    assert.equal(fixture.verified(), false);
  });
  test(label + ' refuses missing, forged, stale and skipped verdicts', () => {
    for (const [key, patch] of [
      ['run', { event: 'pull_request' }],
      ['run', { head_sha: next }],
      ['run', { head_branch: 'main' }],
      ['run', { run_attempt: 2 }],
      ['run', { actor: { login: 'vhpx' } }],
      ['run', { conclusion: 'failure' }],
      ['run', { head_repository: { ...repo, id: 10 } }],
      ['run', { path: 'other' }],
      ['job', { conclusion: 'skipped' }],
      ['job', { name: 'Other' }],
      ['job', { check_run_url: 'mismatch' }],
      ['job', { run_id: 999 }],
      ['jobs', { jobs: [], total_count: 0 }],
      ['checks', { check_runs: [], total_count: 0 }],
      ['check', { check_suite: { id: 999 } }],
      ['check', { app: { id: 123 } }],
      ['check', { head_sha: next }],
      ['check', { conclusion: 'skipped' }],
      ['runs', { total_count: 2 }],
      ['jobs', { total_count: 2 }],
    ]) {
      const fixture = evidence();
      Object.assign(fixture.workflows[i][key], patch);
      assert.throws(fixture.verified, key + ' ' + JSON.stringify(patch));
    }
  });
}

test('only accepts a linear routine range with no intervening protected edit', () => {
  const author = 'vhpx <contact@vohoangphuc.com>';
  const verify = (rows, file, name = author) =>
    verifyLandingRange({
      base,
      head,
      git: (args) => {
        if (args[0] === 'show') return name + '\n' + author;
        return args[0] === 'rev-list' ? rows : file + '\0';
      },
    });
  assert.equal(verify(head + ' ' + base, 'apps/web/view.tsx'), true);
  assert.throws(() => verify(head + ' ' + base, 'a.ts', 'other'), /author/u);
  for (const file of [
    '.github/workflows/ci-plan.yaml',
    'apps/database/x',
    'scripts/ci/land-main.mjs',
    'packages/sdk/src/cli/git-guard-hook.ts',
    'apps/web/src/auth/login.ts',
    'nested/db.sql',
    'scripts/run-tsc-build.js',
    'packages/typescript-config/base.json',
    '.node-version',
    'apps/meet/scripts/type-check.cjs',
    'apps/web/vite.config.ts',
    'vitest.setup.js',
    'vitest.cloudflare.config.ts',
    'jest.config.js',
    'apps/mail/authentication.ts',
    'apps/web/authorize.ts',
    'apps/authn/reauthenticate.ts',
    'apps/calendar/mail-link-preview-decryption.ts',
    'apps/web/ai/provider-credentials/x',
    'apps/mount-acceptance-signer/x',

    'apps/auth/x',
    'packages/auth/x',
    'packages/sso/x',
    'apps/sso-signer/x',
    'packages/authz/x',
    'apps/pay/x',
    'apps/vault-witness/x',
    'apps/web/use-permissions.ts',
    'apps/web/ai-credits-helper.ts',
    'apps/web/user-role.ts',
    'apps/web/api-key.ts',
    'apps/web/checkout.ts',
    'scripts/migrations/x',
    'apps/web/use-passkeys.ts',
    'apps/web/auth/login.tsx',

    'package.json',
    'turbo.json',
    'bun.lock',
    'bunfig.toml',
    '.npmrc',
    'patches/example.patch',
    'tuturuuu.ts',
    'tuturuuu.ci.ts',
    'vitest.config.ts',
    'scripts/turbo-local.js',
    'scripts/run-script-tests.js',
    'scripts/host-tools.js',
    'scripts/paused-runtimes.js',
    'packages/payment/x',
    'packages/payment-core/x',
    'packages/vault-crypto/x',
    'packages/session/x',
    'apps/workspace-secrets/x',
    'apps/web/mfa.ts',
    'apps/web/billing/page.ts',
    'apps/web/use-credits.ts',
    'apps/web/encryption/x',
    'apps/web/payment.ts',
    'apps/web/sessions/x',
    '.github/actions/test/action.yml',
  ]) {
    assert.throws(() => verify(head + ' ' + base, file), /gated/u);
  }
  for (const rows of [
    '',
    head + ' ' + next,
    head + ' ' + base + ' ' + next,
    Array(11)
      .fill(head + ' ' + base)
      .join('\n'),
  ]) {
    assert.throws(() => verify(rows, 'a.ts'));
  }
});

test('private review binds source parent, tree, receipt, owner, expiry and unchanged disjoint patch', () => {
  const approved = {
    commit: head,
    base,
    tree: next,
    risk: 'routine',
    approved: true,
    holds: [],
    owner: 'feature',
    reviewer: 'reader',
    receipt: 'r1',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  function verify(patch = {}, upstream = 'a.ts', changed = 'same') {
    const git = (args) => {
      if (args[0] === 'show')
        return args[2] === '--format=%B' ? 'message' : base + '\n' + next;
      if (args[0] === 'rev-parse') return next;
      if (args.includes('--raw')) return args.includes(head) ? 'same' : changed;
      return (args.includes(head) ? 'b.ts' : upstream) + '\0';
    };
    return checkReview({ ...approved, ...patch }, head, rebuilt, git);
  }
  verify();
  for (const patch of [
    { base: next },
    { tree: head },
    { commit: next },
    { holds: ['freeze'] },
    { reviewer: ' Feature ' },
    { receipt: '' },
    { expiresAt: '2000-01-01T00:00:00Z' },
    { approved: false },
    { risk: 'database' },
  ]) {
    assert.throws(() => verify(patch));
  }
  assert.throws(() => verify({}, 'b.ts'), /Overlapping/u);
  assert.throws(
    () => verify({}, '.github/workflows/type-check.yaml'),
    /gated/u
  );
  assert.throws(() => verify({}, 'a.ts', 'other'), /differ/u);
});

function writerFixture() {
  let tip = base;
  const pushes = [];
  const writer = {
    main: () => tip,
    fetchMain: () => tip,
    prepare: (start) => (start === base ? head : rebuilt),
    publish(ref, id) {
      pushes.push([ref, id]);
      if (ref === 'main') tip = id;
    },
    verified: () => true,
    recheck() {},
    wait() {
      throw new Error('timeout');
    },
  };
  return {
    writer,
    pushes,
    advance: () => {
      tip = next;
    },
  };
}

test('no main push without both verdicts or after a hold', async () => {
  for (const key of ['missing', 'skipped', 'revoked']) {
    const { writer, pushes } = writerFixture();
    const { workflows, verified } = evidence();
    writer.verified = verified;
    if (key === 'missing')
      Object.assign(workflows[0].runs, { total_count: 0, workflow_runs: [] });
    if (key === 'skipped') workflows[1].job.conclusion = 'skipped';
    if (key === 'revoked')
      writer.recheck = () => {
        throw new Error('hold');
      };
    await assert.rejects(land(writer), /timeout|Unproven|hold/u);
    assert.deepEqual(pushes, [[branch, head]]);
  }
});

test('moving main invalidates both prior verdicts and requires a new candidate', async () => {
  const { writer, pushes, advance } = writerFixture();
  const verified = [];
  writer.verified = (start, tip) => {
    verified.push([start, tip]);
    if (start === base) advance();
    return true;
  };
  await land(writer);
  assert.deepEqual(verified, [
    [base, head],
    [next, rebuilt],
  ]);
  assert.deepEqual(pushes, [
    [branch, head],
    ['land/' + next + '-' + rebuilt, rebuilt],
    ['main', rebuilt],
  ]);
});

test('an uncertain promotion never retries', async () => {
  const { writer, pushes } = writerFixture();
  const publish = writer.publish;
  writer.publish = (ref, id) => {
    publish(ref, id);
    if (ref === 'main') throw new Error('connection lost');
  };
  await assert.rejects(land(writer), /connection lost/u);
  assert.deepEqual(pushes, [
    [branch, head],
    ['main', head],
  ]);
});

test('both landing readers require uncached GitHub responses without stale fallback', () => {
  const path = 'actions/runs/123/attempts/1/jobs?per_page=100';
  const result = { status: 0, stdout: '{"jobs":[]}', stderr: '' };
  assert.deepEqual(
    readLandingEvidence(path, (program, args) => {
      assert.equal(program, 'gh');
      assert.deepEqual(args, [
        'api',
        '--hostname',
        'github.com',
        'https://api.github.com/repos/tutur3u/platform/' + path,
      ]);
      return result;
    }),
    { jobs: [] }
  );
  for (const failure of [
    { stderr: 'using stale cache' },
    { status: 1 },
    { error: new Error('timeout') },
    { stdout: 'invalid' },
  ]) {
    assert.throws(() =>
      readLandingEvidence(path, () => ({ ...result, ...failure }))
    );
  }
});

test('candidate and main have distinct effective fetch and push routes', () => {
  const https = 'https://github.com/tutur3u/platform.git';
  const ssh = 'git@github-landing-writer:tutur3u/platform.git';
  const candidate = 'refs/heads/' + branch;
  const main = 'refs/heads/main';
  const pushes = [];
  let override;
  const git = (args, options) => {
    if (args[0] === 'remote') {
      const writer = args.at(-1) === 'main-writer';
      if (writer && args.includes('--push') && override) return override;
      return writer ? ssh : https;
    }
    pushes.push({ args, options });
  };
  for (const bad of [
    https,
    ssh + '\n' + https,
    'git@github.com:tutur3u/platform.git',
  ]) {
    override = bad;
    assert.throws(
      () => pushLanding(git, 'main-writer', main, head),
      /remotes|SSH/u
    );
  }
  override = undefined;
  for (const ref of [
    candidate,
    'refs/tags/release/app/abc',
    'refs/heads/other',
    'refs/heads/main:other',
  ]) {
    assert.throws(
      () => pushLanding(git, 'main-writer', ref, head),
      /only main/u
    );
  }
  for (const ref of [
    main,
    'refs/tags/version',
    candidate + 'x',
    candidate.replace(head, next),
  ]) {
    assert.throws(
      () => pushLanding(git, 'origin', ref, head),
      /candidate ref/u
    );
  }
  assert.equal(pushes.length, 0);
  pushLanding(git, 'origin', candidate, head);
  pushLanding(git, 'main-writer', main, head);
  assert.deepEqual(
    pushes.map((p) => p.args.slice(-2)),
    [
      ['origin', head + ':' + candidate],
      ['main-writer', head + ':' + main],
    ]
  );
  assert.equal(pushes[0].options, undefined);
  assert.match(
    pushes[1].options.env.GIT_SSH_COMMAND,
    /landing-writer\/config/u
  );
  for (const p of pushes) assert(p.args.includes('--no-follow-tags'));
});

test('the chained writer hook independently limits each route to a single allowed ref', () => {
  const hook = fileURLToPath(new URL('./landing-pre-push.sh', import.meta.url));
  const writer = [
    'main-writer',
    'git@github-landing-writer:tutur3u/platform.git',
  ];
  const origin = ['origin', 'https://github.com/tutur3u/platform.git'];
  const zero = '0'.repeat(40);
  const line = (ref, old = base, id = head) =>
    [id, id, ref, old].join(' ') + '\n';
  const main = line('refs/heads/main');
  const candidate = line('refs/heads/' + branch, zero);
  const run = (route, input) =>
    spawnSync('sh', [hook, ...route], { input }).status;
  assert.equal(run(writer, main), 0);
  assert.equal(run(origin, candidate), 0);
  for (const input of [
    line('refs/tags/release/test', zero),
    line('refs/heads/other'),
    line('refs/heads/main', base, zero),
    main + candidate,
    candidate,
    '',
  ])
    assert.equal(run(writer, input), 1);
  assert.equal(run(origin, main), 1);
  assert.equal(run(['origin', writer[1]], candidate), 1);
  assert.equal(run(['main-writer', origin[1]], main), 1);
});
